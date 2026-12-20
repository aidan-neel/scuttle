import {
  Plus as PlusIcon,
  Monitor as MonitorIcon,
  GitBranch as GitBranchIcon,
} from "@mynaui/icons-react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import {
  type Agent,
  type Project,
  SCRATCH_PROJECT_NAME,
  type ThreadRuntime,
} from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";

export const RUNTIMES = [
  { value: "local", label: "Local", icon: <Icon icon={MonitorIcon} /> },
  { value: "worktree", label: "Worktree", icon: <Icon icon={GitBranchIcon} /> },
] as const satisfies ReadonlyArray<{ value: ThreadRuntime; label: string; icon: unknown }>;

// Flex shrinks every item in proportion to its factor, so the tiers sit a million apart:
// a label gives up no visible width while a lower tier still has room to truncate.
export const TRAY_YIELDS_FIRST = "min-w-16 shrink-[1e12]";
export const TRAY_YIELDS_NEXT = "min-w-16 shrink-[1e6]";

// A tray too narrow for every label keeps these chips as icons rather than cutting words short.
export const TRAY_ICON_CHIP = "@max-2xl/tray:min-w-0 @max-2xl/tray:shrink-0";
export const TRAY_ICON_LABEL = "@max-2xl/tray:sr-only";

export const NO_PROJECT_VALUE = "no-project" as const;

export const MASTER_AGENT_VALUE = "master-agent";

export interface ComposerProjectControl {
  readonly masterAgent?:
    | {
        readonly agent: Agent;
        readonly selected: boolean;
        readonly onSelect: () => void;
      }
    | undefined;
  readonly projects: ReadonlyArray<Project>;
  readonly activeProject: Project | null;
  readonly onSelectProject: (project: Project) => void;
  readonly onSelectScratch: () => void;
  readonly onAddProject: () => void;
}

interface ProjectPickerProps {
  readonly project: ComposerProjectControl;
  readonly side?: "top" | "bottom";
  readonly className?: string;
}

export const projectPickerOptions = (projects: ReadonlyArray<Project>, iconClassName: string) => [
  {
    value: NO_PROJECT_VALUE,
    label: SCRATCH_PROJECT_NAME,
    icon: (
      <ProjectMark
        project={{ name: SCRATCH_PROJECT_NAME, isScratch: true }}
        className={iconClassName}
      />
    ),
  },
  ...projects
    .filter((item) => !item.isScratch)
    .map((item) => ({
      value: item.id,
      label: item.name,
      icon: <ProjectMark project={item} className={iconClassName} />,
    })),
];

export function ProjectPicker({ project, side = "top", className }: ProjectPickerProps) {
  const { masterAgent, projects, activeProject, onSelectProject, onSelectScratch, onAddProject } =
    project;
  const options = projectPickerOptions(projects, "size-3");
  const master = masterAgent?.agent;
  const value = masterAgent?.selected
    ? MASTER_AGENT_VALUE
    : activeProject === null || activeProject.isScratch
      ? NO_PROJECT_VALUE
      : activeProject.id;

  return (
    <Picker
      label="Project"
      variant="bare"
      side={side}
      value={value}
      options={
        master
          ? [
              {
                value: MASTER_AGENT_VALUE,
                label: master.name,
                icon: <BotIdenticon avatar={botAvatarFor(master)} size="sm" />,
              },
              ...options,
            ]
          : options
      }
      onValueChange={(id) => {
        if (id === MASTER_AGENT_VALUE && masterAgent) {
          masterAgent.onSelect();
          return;
        }
        if (id === NO_PROJECT_VALUE) {
          onSelectScratch();
          return;
        }
        const picked = projects.find((item) => item.id === id);
        if (picked) onSelectProject(picked);
      }}
      action={{ label: "Add project…", icon: PlusIcon, onSelect: onAddProject }}
      className={className ?? "max-w-40 shrink-0"}
      labelClassName={TRAY_ICON_LABEL}
    />
  );
}
