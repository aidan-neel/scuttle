import { Check as CheckIcon, GridSolid as GridSolidIcon } from "@mynaui/icons-react";
import type { Project } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { type ReactNode, useEffect, useState } from "react";
import { warmHomeListing } from "@/components/home/useFolderListings.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { LazyAddProjectDialog } from "./lazyDialogs.ts";
import { shownProjects } from "./projectListModel.ts";
import { SidebarEmptyState } from "./SidebarEmptyState.tsx";
import { SidebarSection } from "./SidebarSection.tsx";

const ROW_CLASS =
  "group/project flex h-[1.875rem] w-full cursor-pointer items-center gap-2 rounded-row pr-2.5 pl-2 text-left text-label outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus";

const EMPTY_PROJECT_MARK = <ProjectMark project={{ name: "", isScratch: true }} />;

function ProjectRow({
  mark,
  name,
  selected,
  onSelect,
}: {
  readonly mark: ReactNode;
  readonly name: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(ROW_CLASS, selected ? "text-fg" : "text-fg-secondary")}
      >
        <span className="grid size-5 shrink-0 place-items-center">{mark}</span>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {selected && <Icon icon={CheckIcon} className="size-3.5 shrink-0 text-fg" />}
      </button>
    </li>
  );
}

interface ProjectListProps {
  readonly projectId: ProjectId | null;
  readonly onSelect: (projectId: ProjectId | null) => void;
}

export function ProjectList({ projectId, onSelect }: ProjectListProps) {
  const projects = useWorkspaceSelector((s) => s.projects);
  const loading = useWorkspaceSelector((s) => s.loading);
  const { listDirectory } = useWorkspaceActions();
  const [expanded, setExpanded] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const { shown, foldable } = shownProjects(projects, { selectedId: projectId, expanded });
  const selected = projects.find((project) => project.id === projectId);
  const isEmpty = !loading && !projects.some((project) => !project.isScratch);

  useEffect(() => preloadWhenIdle(LazyAddProjectDialog), []);

  const openAdd = () => {
    warmHomeListing(listDirectory);
    setAddOpen(true);
  };

  const renderProject = (project: Project) => (
    <ProjectRow
      key={project.id}
      mark={<ProjectMark project={project} className="size-4.5 rounded-[0.3125rem]" />}
      name={project.name}
      selected={project.id === projectId}
      onSelect={() => onSelect(project.id)}
    />
  );

  return (
    <>
      <SidebarSection
        id="projects"
        title="Projects"
        collapsedDetail={selected?.name}
        add={{ label: "Add project", onAdd: openAdd }}
      >
        {isEmpty ? (
          <SidebarEmptyState mark={EMPTY_PROJECT_MARK} action="Add a project" onAction={openAdd} />
        ) : (
          <ul>
            <ProjectRow
              mark={
                <Icon
                  icon={GridSolidIcon}
                  className={cn("size-4", projectId === null ? "text-fg" : "text-fg-muted")}
                />
              }
              name="All projects"
              selected={projectId === null}
              onSelect={() => onSelect(null)}
            />
            {shown.map(renderProject)}
            {foldable > 0 && (
              <li>
                <button
                  type="button"
                  tabIndex={0}
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                  className={cn(ROW_CLASS, "pl-9 text-fg-muted")}
                >
                  {expanded ? "Show fewer" : `Show ${foldable} more`}
                </button>
              </li>
            )}
          </ul>
        )}
      </SidebarSection>
      <LazyMount when={addOpen} onDismiss={() => setAddOpen(false)}>
        <LazyAddProjectDialog open={addOpen} onOpenChange={setAddOpen} />
      </LazyMount>
    </>
  );
}
