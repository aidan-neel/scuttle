import { Dialog } from "@base-ui/react/dialog";
import type { CaptainFacet, UpdateCaptainRequest } from "@scuttle/contracts";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { DialogCloseButton, DialogShell } from "@/components/ui/DialogShell.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { cn } from "@/lib/utils";
import { PaneFailed, type PaneLoad, PaneLoading } from "../workspace/PaneNotice.tsx";
import {
  AutomationsPane,
  type AutomationsPaneData,
  IssuesPane,
  type IssuesPaneData,
  SkillsMcpPane,
  type SkillsMcpPaneData,
} from "./CaptainAuxPanes.tsx";
import { CaptainHero } from "./CaptainHero.tsx";
import type { CaptainModelOption } from "./captainModels.ts";
import { CaptainSettingsFooter, type DangerActions } from "./CaptainSettingsFooter.tsx";
import { DrivePane, type DrivePaneData } from "./DrivePane.tsx";
import { GeneralPane } from "./GeneralPane.tsx";
import { ModelsPane } from "./ModelsPane.tsx";
import { type CaptainDraftState, useCaptainDraft } from "./useCaptainDraft.ts";
import { useDiscardGuard } from "./useDiscardGuard.tsx";

const PANES = [
  { id: "general", label: "General" },
  { id: "models", label: "Models" },
  { id: "automations", label: "Automations" },
  { id: "skills", label: "Skills" },
  { id: "drive", label: "Drive" },
  { id: "issues", label: "Issues" },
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
  readonly danger: DangerActions;
  /** The control that shows and moves where the Captain runs. */
  readonly renderEnvironment?: (close: () => void) => ReactNode;
}

export interface CaptainSettingsModalProps extends CaptainSettingsContent {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onUpdate: (patch: UpdateCaptainRequest) => Promise<unknown>;
  /** Dialogs that open on top of this one. */
  readonly children?: ReactNode;
}

export function CaptainSettingsModal({
  open,
  onOpenChange,
  onUpdate,
  children,
  ...content
}: CaptainSettingsModalProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const [fileDirty, setFileDirty] = useState(false);
  const state = useCaptainDraft({
    open,
    captain: content.captain,
    onUpdate,
    onSaved: () => close(),
  });
  const closing = useDiscardGuard(fileDirty || state.dirty);

  const close = () =>
    closing.guard(() => {
      setFileDirty(false);
      onOpenChange(false);
    });

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      popupRef={popupRef}
      initialFocus={popupRef}
      className="top-[10vh] max-h-[calc(90vh-1.5rem)] w-[min(28.25rem,calc(100vw-2rem))]"
    >
      <SettingsBody
        {...content}
        state={state}
        guardClose={closing.guard}
        fileDirty={fileDirty}
        onFileDirtyChange={setFileDirty}
        onClose={close}
      />
      {closing.dialog}
      {children}
    </DialogShell>
  );
}

function SettingsBody({
  captain,
  initialPane = "general",
  models,
  drive,
  automations,
  skills,
  issues,
  danger,
  renderEnvironment,
  state,
  guardClose,
  fileDirty,
  onFileDirtyChange,
  onClose,
}: CaptainSettingsContent & {
  readonly state: CaptainDraftState;
  readonly guardClose: (action: () => void) => void;
  readonly fileDirty: boolean;
  readonly onFileDirtyChange: (dirty: boolean) => void;
  readonly onClose: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<CaptainSettingsPane>(initialPane);
  const leavingFile = useDiscardGuard(fileDirty);
  const { draft, edit } = state;

  const show = (next: CaptainSettingsPane) =>
    leavingFile.guard(() => {
      onFileDirtyChange(false);
      setPane(next);
      scrollRef.current?.scrollTo({ top: 0 });
    });

  const saveOnEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    const { target } = event;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    void state.save();
  };

  const panes: Record<CaptainSettingsPane, () => ReactNode> = {
    general: () => (
      <div onKeyDown={saveOnEnter}>
        <GeneralPane {...state} environment={renderEnvironment?.(onClose)} />
      </div>
    ),
    models: () => <ModelsPane draft={draft} edit={edit} models={models} />,
    automations: () => (
      <AutomationsPane
        {...automations}
        checkIn={draft.checkIn}
        onCheckInChange={(checkIn) => edit({ checkIn })}
      />
    ),
    skills: () => <SkillsMcpPane {...skills} />,
    drive: () => (
      <div className="@container/pane -mr-1 mb-1.5 -ml-2 flex h-[clamp(15rem,calc(90vh-25.5rem),27rem)] flex-col overflow-hidden rounded-card bg-canvas shadow-raised">
        {drive.kind === "ready" && (
          <DrivePane
            {...drive.value}
            captain={captain}
            renderHeader={(tools) => (
              <div className="flex h-10 shrink-0 items-center gap-1.5 pr-2 pl-3">{tools}</div>
            )}
            onDirtyChange={onFileDirtyChange}
          />
        )}
        {drive.kind === "failed" && <PaneFailed onRetry={drive.onRetry} className="flex-1" />}
        {drive.kind === "loading" && <PaneLoading className="flex-1" />}
      </div>
    ),
    issues: () => <IssuesPane {...issues} onOpen={(id) => guardClose(() => issues.onOpen(id))} />,
  };

  return (
    <>
      <Dialog.Title className="sr-only">{captain.name} settings</Dialog.Title>
      <DialogCloseButton />
      <div onKeyDown={saveOnEnter} className="shrink-0">
        <CaptainHero draft={draft} savedName={captain.name} onEdit={edit} />
      </div>
      <nav
        aria-label="Settings"
        className="flex shrink-0 flex-wrap justify-between gap-y-1 px-5 max-[28rem]:justify-start pb-3.5"
      >
        {PANES.map(({ id, label }) => {
          const active = id === pane;
          return (
            <button
              key={id}
              type="button"
              tabIndex={0}
              onClick={() => active || show(id)}
              {...(active ? { "aria-current": "page" as const } : {})}
              className={cn(
                "flex h-7.5 shrink-0 cursor-pointer items-center rounded-control px-2.5 text-label font-medium outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                active ? "bg-fg/10 text-fg" : "text-fg-muted hover:bg-(--wash) hover:text-fg",
              )}
            >
              {label}
            </button>
          );
        })}
      </nav>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <MorphHeight>
          <section
            key={pane}
            aria-label={PANES.find(({ id }) => id === pane)?.label}
            className="flex flex-col pr-4 pb-1.5 pl-5"
          >
            {panes[pane]()}
          </section>
        </MorphHeight>
      </div>
      <CaptainSettingsFooter
        {...state}
        name={captain.name}
        danger={danger}
        showSave={pane !== "drive" || state.dirty || state.phase === "saved"}
      />
      {leavingFile.dialog}
    </>
  );
}
