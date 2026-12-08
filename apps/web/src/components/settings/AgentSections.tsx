import { Plus as PlusIcon, TrashTwo as TrashTwoIcon } from "@mynaui/icons-react";
import type { Project } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { AddProjectDialog } from "@/components/shell/AddProjectDialog.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { removalNeighbors, useRemovalFocus } from "@/lib/removalFocus.ts";
import { useSlowLoading } from "@/lib/useSlowLoading.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CloudProjectsGroup } from "./CloudProjectsGroup.tsx";
import { SettingsGroup } from "./primitives.tsx";
import { ProjectSetupDialog } from "./ProjectSetupDialog.tsx";
import { ProjectsListSkeleton } from "./SettingsSkeletons.tsx";

const projectKindLabel = (project: Project) => {
  if (project.isScratch) return "Threads without a folder";

  return project.isGitRepo ? "Git repository" : "Local folder";
};

export function ProjectsSection() {
  const navigate = useNavigate();
  const loading = useWorkspaceSelector((s) => s.loading);
  const projects = useWorkspaceSelector((s) => s.projects);
  const modelTiers = useWorkspaceSelector((s) => s.modelTiers);
  const { deleteProject } = useWorkspaceActions();
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<Project | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const removalFocus = useRemovalFocus();
  const [setupId, setSetupId] = useState<string | null>(null);
  const setupProject = projects.find((project) => project.id === setupId) ?? null;
  const isInitialLoading = loading && projects.length === 0;
  const showSkeleton = useSlowLoading(isInitialLoading);
  return (
    <>
      <SettingsGroup
        title={
          isInitialLoading
            ? "Projects"
            : `${projects.length} project${projects.length === 1 ? "" : "s"}`
        }
        action={
          <Button ref={addRef} variant="secondary" size="md" onClick={() => setAddOpen(true)}>
            <Icon icon={PlusIcon} />
            Add project
          </Button>
        }
      >
        {showSkeleton ? (
          <Skeleton loading id="settings-projects" label="Loading projects">
            <ProjectsListSkeleton />
          </Skeleton>
        ) : isInitialLoading ? null : projects.length === 0 ? (
          <div className="px-4 py-6 text-label text-fg-muted">No projects yet.</div>
        ) : (
          <div ref={listRef} className="divide-y divide-line">
            {projects.map((project) => {
              const age = formatRelativeAge(project.lastActivityAt);
              return (
                <div key={project.id} className="flex items-center gap-3 px-4 py-3">
                  <ProjectMark project={project} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-body font-medium text-fg">{project.name}</span>
                      {project.threadCode !== undefined && (
                        <span className="shrink-0 font-mono text-meta text-fg-faint">
                          {project.threadCode}
                        </span>
                      )}
                      {project.isGitRepo && (
                        <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-meta text-fg-muted">
                          {project.defaultBranch}
                        </span>
                      )}
                    </div>
                    <div className="text-label text-fg-muted">
                      {projectKindLabel(project)}
                      {age.length > 0 && ` · active ${age === "now" ? "just now" : `${age} ago`}`}
                    </div>
                  </div>
                  {!project.isScratch && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSetupId(project.id)}
                      className="text-meta text-fg-muted"
                    >
                      Setup
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void navigate({
                        to: "/settings/$section",
                        params: { section: "stack" },
                        search: { scope: "project", projectId: project.id },
                      })
                    }
                    className="text-meta text-fg-muted"
                  >
                    {Object.keys(modelTiers.projects[project.id] ?? {}).length > 0
                      ? `Stack (${Object.keys(modelTiers.projects[project.id] ?? {}).length})`
                      : "Model stack"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-project-remove={project.id}
                    aria-label={`Remove ${project.name} from Scuttle`}
                    onClick={() => setRemoving(project)}
                    className="hover:text-danger"
                  >
                    <Icon icon={TrashTwoIcon} />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </SettingsGroup>
      <CloudProjectsGroup />
      <AddProjectDialog open={addOpen} onOpenChange={setAddOpen} />
      <ProjectSetupDialog
        project={setupProject}
        onOpenChange={(next) => !next && setSetupId(null)}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={
          removing?.isScratch === true
            ? "Remove threads without a project?"
            : `Remove ${removing?.name ?? "project"}?`
        }
        description={
          removing?.isScratch === true
            ? "This removes every thread without a project from Scuttle. Files in its folder are not touched."
            : "This removes the project and all of its threads from Scuttle. Files on disk are not touched."
        }
        confirmLabel="Remove project"
        returnFocus={removalFocus.returnFocus}
        onConfirm={async () => {
          if (removing === null) return;
          const buttons = [
            ...(listRef.current?.querySelectorAll<HTMLElement>("[data-project-remove]") ?? []),
          ];
          const neighbors = removalNeighbors(
            buttons,
            (button) => button.dataset.projectRemove === removing.id,
          );
          await deleteProject(removing.id);
          removalFocus.afterRemoval([...neighbors, addRef.current]);
        }}
      />
    </>
  );
}
