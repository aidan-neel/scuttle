import {
  Plus as PlusIcon,
  Monitor as MonitorIcon,
  GitBranch as GitBranchIcon,
} from "@mynaui/icons-react";
import type { Project, ThreadRuntime } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { PillLabel, Picker, pillTriggerClass } from "@/components/ui/Picker.tsx";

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

export interface ComposerProjectControl {
  readonly projects: ReadonlyArray<Project>;
  readonly activeProject: Project | null;
  readonly onSelectProject: (project: Project) => void;
  readonly onAddProject: () => void;
}

interface ProjectPickerProps {
  readonly project: ComposerProjectControl;
  readonly side?: "top" | "bottom";
  readonly className?: string;
}

export function ProjectPicker({ project, side = "top", className }: ProjectPickerProps) {
  const { projects, activeProject, onSelectProject, onAddProject } = project;
  if (!activeProject) {
    return (
      <button
        type="button"
        tabIndex={0}
        onClick={onAddProject}
        className={pillTriggerClass(className, "bare")}
      >
        <Icon icon={PlusIcon} />
        <PillLabel>Add project</PillLabel>
      </button>
    );
  }
  return (
    <Picker
      label="Project"
      variant="bare"
      side={side}
      value={activeProject.id}
      options={projects.map((item) => ({
        value: item.id,
        label: item.name,
        icon: <Identicon name={item.name} size="sm" className="size-3" />,
      }))}
      onValueChange={(id) => {
        const picked = projects.find((item) => item.id === id);
        if (picked) onSelectProject(picked);
      }}
      action={{ label: "Add project…", icon: PlusIcon, onSelect: onAddProject }}
      className={className ?? "max-w-40 shrink-0"}
      labelClassName={TRAY_ICON_LABEL}
    />
  );
}
