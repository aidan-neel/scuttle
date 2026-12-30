import type { Project } from "@scuttle/contracts";

export const PROJECTS_SHOWN = 6;

/**
 * The projects to list, with the one for threads outside a project last. A long list folds to the
 * first few plus the selected one; `foldable` counts the rows the fold hides or can hide again.
 */
export const shownProjects = <T extends Pick<Project, "id" | "isScratch">>(
  projects: ReadonlyArray<T>,
  { selectedId, expanded }: { readonly selectedId: string | null; readonly expanded: boolean },
): { readonly shown: ReadonlyArray<T>; readonly foldable: number } => {
  const ordered = [
    ...projects.filter((project) => !project.isScratch),
    ...projects.filter((project) => project.isScratch),
  ];
  // Folding a single row away would only swap it for the button that brings it back.
  if (ordered.length <= PROJECTS_SHOWN + 1) return { shown: ordered, foldable: 0 };

  const folded = ordered.filter(
    (project, index) => index < PROJECTS_SHOWN || project.id === selectedId,
  );

  return { shown: expanded ? ordered : folded, foldable: ordered.length - folded.length };
};
