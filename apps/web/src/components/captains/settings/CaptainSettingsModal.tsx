import { Dialog } from "@base-ui/react/dialog";
import type { CaptainFacet, UpdateCaptainRequest } from "@scuttle/contracts";
import {
  Activity as ActivityIcon,
  ClockCircle as ClockCircleIcon,
  DangerTriangle as DangerTriangleIcon,
  FineTune as FineTuneIcon,
  HardDrive as HardDriveIcon,
  ListCheck as ListCheckIcon,
  Puzzle as PuzzleIcon,
  UserCircle as UserCircleIcon,
} from "@mynaui/icons-react";
import { type ReactNode, useRef, useState } from "react";
import { DialogAlert, DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import {
  AutomationsPane,
  type AutomationsPaneData,
  DangerPane,
  type DangerPaneData,
  IssuesPane,
  type IssuesPaneData,
  ModelsPane,
  SkillsMcpPane,
  type SkillsMcpPaneData,
} from "./CaptainAuxPanes.tsx";
import { CaptainMark } from "./CaptainMark.tsx";
import type { CaptainModelOption } from "./captainModels.ts";
import { DrivePane, type DrivePaneData } from "./DrivePane.tsx";
import { IdentityPane, LimitsPane } from "./IdentityLimitsPanes.tsx";
import { PaneFailed, type PaneLoad, PaneLoading } from "../workspace/PaneNotice.tsx";
import { PaneHeader } from "./PaneFrame.tsx";
import { useDiscardGuard } from "./useDiscardGuard.tsx";

const PANES = [
  { id: "identity", label: "Identity", icon: UserCircleIcon },
  { id: "drive", label: "Drive", icon: HardDriveIcon },
  { id: "limits", label: "Limits", icon: ActivityIcon },
  { id: "automations", label: "Automations", icon: ClockCircleIcon },
  { id: "models", label: "Models", icon: FineTuneIcon },
  { id: "skills", label: "Skills & MCP", icon: PuzzleIcon },
  { id: "issues", label: "Issues", icon: ListCheckIcon },
  { id: "danger", label: "Danger", icon: DangerTriangleIcon },
] as const;

export type CaptainSettingsPane = (typeof PANES)[number]["id"];

interface CaptainSettingsContent {
  readonly captain: CaptainFacet;
  readonly initialPane?: CaptainSettingsPane;
  readonly models: ReadonlyArray<CaptainModelOption>;
  readonly drive: PaneLoad<DrivePaneData>;
  readonly automations: AutomationsPaneData;
  readonly skills: SkillsMcpPaneData;
  readonly issues: IssuesPaneData;
  readonly danger: DangerPaneData;
  /** Shown at once and put back if the promise rejects. */
  readonly onUpdate: (patch: UpdateCaptainRequest) => Promise<unknown>;
}

export interface CaptainSettingsModalProps extends CaptainSettingsContent {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Dialogs that open on top of this one. */
  readonly children?: ReactNode;
}

export function CaptainSettingsModal({
  open,
  onOpenChange,
  children,
  ...content
}: CaptainSettingsModalProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  const { guard, dialog } = useDiscardGuard(dirty);

  const close = () =>
    guard(() => {
      setDirty(false);
      onOpenChange(false);
    });

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      popupRef={popupRef}
      initialFocus={popupRef}
      className="inset-0 m-auto h-[min(692px,calc(100dvh-48px))] w-[min(1180px,calc(100vw-48px))] rounded-dock border border-edge bg-panel shadow-[var(--shadow-modal)]"
    >
      <SettingsBody {...content} guard={guard} onDirtyChange={setDirty} onClose={close} />
      {dialog}
      {children}
    </DialogShell>
  );
}

function SettingsBody({
  captain: saved,
  initialPane = "identity",
  models,
  drive,
  automations,
  skills,
  issues,
  danger,
  onUpdate,
  guard,
  onDirtyChange,
  onClose,
}: CaptainSettingsContent & {
  readonly guard: (action: () => void) => void;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onClose: () => void;
}) {
  const [pane, setPane] = useState<CaptainSettingsPane>(initialPane);
  const [pending, setPending] = useState<ReadonlyArray<UpdateCaptainRequest>>([]);
  const [failed, setFailed] = useState(false);
  const captain: CaptainFacet = pending.reduce<CaptainFacet>(
    (facet, patch) => ({ ...facet, ...patch }),
    saved,
  );

  const update = async (patch: UpdateCaptainRequest) => {
    setFailed(false);
    setPending((patches) => [...patches, patch]);
    try {
      await onUpdate(patch);
    } catch {
      setFailed(true);
    }
    setPending((patches) => patches.filter((other) => other !== patch));
  };

  const shared = {
    captain,
    onUpdate: (patch: UpdateCaptainRequest) => void update(patch),
    onClose,
  };
  const panes: Record<CaptainSettingsPane, () => ReactNode> = {
    identity: () => <IdentityPane {...shared} />,
    drive: () =>
      drive.kind === "ready" ? (
        <DrivePane
          {...drive.value}
          captain={captain}
          renderHeader={(tools) => (
            <PaneHeader title="Drive" onClose={onClose}>
              {tools}
            </PaneHeader>
          )}
          onDirtyChange={onDirtyChange}
        />
      ) : (
        <>
          <PaneHeader title="Drive" onClose={onClose} />
          {drive.kind === "failed" ? (
            <PaneFailed onRetry={drive.onRetry} className="flex-1" />
          ) : (
            <PaneLoading className="flex-1" />
          )}
        </>
      ),
    limits: () => <LimitsPane {...shared} models={models} />,
    automations: () => <AutomationsPane {...shared} automations={automations} />,
    models: () => <ModelsPane {...shared} models={models} />,
    skills: () => <SkillsMcpPane {...skills} onClose={onClose} />,
    issues: () => <IssuesPane {...issues} onClose={onClose} />,
    danger: () => <DangerPane {...danger} name={captain.name} onClose={onClose} />,
  };

  const show = (next: CaptainSettingsPane) =>
    guard(() => {
      onDirtyChange(false);
      setPane(next);
    });

  return (
    <div className="@container/settings flex min-h-0 flex-1">
      <Dialog.Title className="sr-only">{captain.name} settings</Dialog.Title>
      <nav
        aria-label="Settings"
        className="flex w-49 shrink-0 flex-col gap-0.5 overflow-y-auto px-2.5 py-3.5 @max-[46rem]/settings:w-13 @max-[46rem]/settings:px-2"
      >
        <div className="mb-2.5 flex h-10 shrink-0 items-center gap-2.5 px-1.5 @max-[46rem]/settings:px-1">
          <CaptainMark avatar={captain.avatar} size="nav" />
          <span className="truncate text-title font-semibold text-fg @max-[46rem]/settings:hidden">
            {captain.name}
          </span>
        </div>
        {PANES.map(({ id, label, icon }) => {
          const active = id === pane;
          return (
            <button
              key={id}
              type="button"
              tabIndex={0}
              title={label}
              onClick={() => active || show(id)}
              {...(active ? { "aria-current": "page" as const } : {})}
              className={cn(
                "flex h-7.5 shrink-0 cursor-pointer items-center gap-2.25 rounded-row px-2.25 text-left text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus @max-[46rem]/settings:px-2.5",
                active
                  ? "bg-selected font-semibold text-fg"
                  : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
              )}
            >
              <Icon icon={icon} className="size-4 shrink-0" />
              <span className="truncate @max-[46rem]/settings:sr-only">{label}</span>
            </button>
          );
        })}
      </nav>
      <div
        key={pane}
        className="@container/pane my-1.5 mr-1.5 flex min-w-0 flex-1 flex-col overflow-hidden rounded-composer bg-canvas"
      >
        {panes[pane]()}
        {failed && (
          <div className="flex h-10 shrink-0 items-center px-4.5">
            <DialogAlert message="Couldn't save" />
          </div>
        )}
      </div>
    </div>
  );
}
