import { Monitor as MonitorIcon, GitBranch as GitBranchIcon } from "@mynaui/icons-react";
import { type Project, SCRATCH_PROJECT_NAME, type ThreadRuntime } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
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
