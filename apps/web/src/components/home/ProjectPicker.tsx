import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import type { Agent, Project } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { type ReactNode, useRef } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { pillTriggerClass } from "@/components/ui/Picker.tsx";
import { useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { cn } from "@/lib/utils";
import {
  NO_PROJECT_VALUE,
  projectPickerOptions,
  TRAY_ICON_CHIP,
  TRAY_ICON_LABEL,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import type { NewThreadCheckoutState } from "./NewThreadCheckout.tsx";
import type { OrchestratorRow } from "./newThreadTarget.ts";

export interface ComposerProjectControl {
  readonly orchestrators?:
    | {
        readonly rows: ReadonlyArray<OrchestratorRow>;
        readonly selected: Agent | null;
        readonly onSelect: (agent: Agent) => void;
      }
    | undefined;
  readonly projects: ReadonlyArray<Project>;
  readonly activeProject: Project | null;
  readonly checkout?: Pick<NewThreadCheckoutState, "choice" | "choose">;
  readonly onSelectProject: (project: Project) => void;
  readonly onSelectScratch: () => void;
  readonly onAddProject: () => void;
}

const ROW_CLASS =
  "flex h-8 cursor-pointer items-center rounded-chip px-2 text-label text-fg-secondary outline-none transition-colors duration-100 select-none data-checked:text-fg data-highlighted:bg-(--wash) data-highlighted:text-fg";

const MARK_CLASS = "size-[0.9375rem] shrink-0";

// Clears the composer edge beneath the trigger, so the open menu covers neither heading nor draft.
const POPUP_OFFSET_PX = 14;

const CHECKOUT_LABELS = { worktree: "New worktree", local: "Current checkout" } as const;

/** Where a new thread works: a project, and for a Git project whether it gets its own worktree. */
export function ProjectPicker({ project }: { readonly project: ComposerProjectControl }) {
  const { orchestrators, projects, activeProject, onSelectProject, onSelectScratch, onAddProject } =
    project;
  const popupRef = useRef<HTMLDivElement | null>(null);
  const finalFocus = useComposerReturnFocus(popupRef);

  const options = projectPickerOptions(projects, MARK_CLASS);
  const orchestrator = orchestrators?.selected ?? null;
  const value =
    orchestrator !== null
      ? orchestrator.id
      : activeProject === null || activeProject.isScratch
        ? NO_PROJECT_VALUE
        : activeProject.id;
  const current =
    orchestrator !== null ? undefined : options.find((option) => option.value === value);
  const label = orchestrator?.name ?? current?.label ?? activeProject?.name ?? "";
  const triggerIcon =
    orchestrator !== null ? (
      <BotIdenticon avatar={botAvatarFor(orchestrator)} size="sm" />
    ) : (
      current?.icon
    );
  const checkout =
    orchestrator === null && activeProject?.isGitRepo === true ? project.checkout : undefined;
  const checkoutNote = checkout?.choice.kind === "local" ? CHECKOUT_LABELS.local : null;

  const selectProject = (next: unknown) => {
    const agent = orchestrators?.rows.find((row) => row.agent.id === next)?.agent;
    if (agent !== undefined) {
      orchestrators?.onSelect(agent);
      return;
    }
    if (next === NO_PROJECT_VALUE) {
      onSelectScratch();
      return;
    }
    const picked = projects.find((item) => item.id === next);
    if (picked !== undefined) onSelectProject(picked);
  };

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        tabIndex={0}
        aria-label={`Project: ${label}${checkoutNote === null ? "" : `, ${checkoutNote}`}`}
        title={label}
        className={pillTriggerClass(cn(TRAY_YIELDS_NEXT, TRAY_ICON_CHIP), "tray")}
      >
        {triggerIcon}
        <span
          className={cn(
            "max-w-40 min-w-0 truncate leading-[1.125rem] font-medium text-fg-secondary transition-colors duration-(--dur-hover) group-hover/pill:text-fg group-data-popup-open/pill:text-fg",
            TRAY_ICON_LABEL,
          )}
        >
          {label}
        </span>
        {checkoutNote !== null && (
          <span className={cn("shrink-0 leading-[1.125rem] text-fg-muted", TRAY_ICON_LABEL)}>
            {checkoutNote}
          </span>
        )}
      </Menu.Trigger>
      <MenuPopup
        label="Project"
        sideOffset={POPUP_OFFSET_PX}
        popupRef={popupRef}
        finalFocus={finalFocus}
        disableAnchorTracking
        className="flex w-[19.5rem] flex-col overflow-hidden p-0"
      >
        <Menu.RadioGroup
          value={value}
          onValueChange={selectProject}
          className="min-h-0 overflow-y-auto overscroll-contain px-1.5 pt-1.5"
        >
          {orchestrators !== undefined && orchestrators.rows.length > 0 && (
            <>
              {orchestrators.rows.map(({ agent, hostName }) => (
                <ProjectRow
                  key={agent.id}
                  value={agent.id}
                  label={agent.name}
                  detail={hostName}
                  icon={<BotIdenticon avatar={botAvatarFor(agent)} size="sm" />}
                />
              ))}
              <MenuSeparator />
            </>
          )}
          {options.map((option) => (
            <ProjectRow key={option.value} {...option} />
          ))}
        </Menu.RadioGroup>
        <div className="shrink-0 px-1.5 pb-1.5">
          <Menu.Item onClick={onAddProject} className={cn(ROW_CLASS, "text-fg-muted")}>
            <Icon icon={PlusIcon} className={MARK_CLASS} />
            <span className="ml-2.5">Add project</span>
          </Menu.Item>
        </div>
        {checkout !== undefined && <CheckoutSwitch checkout={checkout} />}
      </MenuPopup>
    </Menu.Root>
  );
}

function ProjectRow({
  value,
  label,
  detail = null,
  icon,
}: {
  readonly value: string;
  readonly label: string;
  readonly detail?: string | null;
  readonly icon: ReactNode;
}) {
  return (
    <Menu.RadioItem value={value} closeOnClick className={ROW_CLASS}>
      {icon}
      <span className="ml-2.5 min-w-0 truncate">{label}</span>
      {detail !== null && (
        <span className="ml-2 max-w-24 shrink-0 truncate text-fg-muted">{detail}</span>
      )}
      <Menu.RadioItemIndicator className="ml-1.5 shrink-0 text-fg">
        <Icon icon={CheckIcon} className="size-[0.9375rem]" />
      </Menu.RadioItemIndicator>
    </Menu.RadioItem>
  );
}

/** Stays open when picked, so the reader sees the switch land. */
function CheckoutSwitch({
  checkout,
}: {
  readonly checkout: Pick<NewThreadCheckoutState, "choice" | "choose">;
}) {
  return (
    <div className="shrink-0 border-t border-edge p-1.5">
      <Menu.RadioGroup
        aria-label="Work in"
        value={checkout.choice.kind === "local" ? "local" : "worktree"}
        onValueChange={(next: unknown) =>
          checkout.choose(
            next === "local"
              ? { kind: "local" }
              : { kind: "new-worktree", name: null, startFromOrigin: null },
          )
        }
        className="flex gap-0.5"
      >
        <CheckoutSegment value="worktree" icon={<Icon icon={GitBranchIcon} />} />
        <CheckoutSegment value="local" icon={<Icon icon={MonitorIcon} />} />
      </Menu.RadioGroup>
    </div>
  );
}

function CheckoutSegment({
  value,
  icon,
}: {
  readonly value: keyof typeof CHECKOUT_LABELS;
  readonly icon: ReactNode;
}) {
  return (
    <Menu.RadioItem
      value={value}
      closeOnClick={false}
      className="flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-chip text-label whitespace-nowrap text-fg-muted outline-none transition-colors duration-100 select-none data-checked:bg-(--wash) data-checked:text-fg data-highlighted:text-fg focus-visible:shadow-focus [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      {icon}
      {CHECKOUT_LABELS[value]}
    </Menu.RadioItem>
  );
}
