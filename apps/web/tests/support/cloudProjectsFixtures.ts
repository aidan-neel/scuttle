import type { Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";

export const OBSIDIAN_ID = "github:acme/obsidian";

export const DAYLIGHT_ID = "github:acme/daylight";

const cloudProject = (id: string, name: string) => ({
  id,
  name,
  repoUrl: `https://github.com/acme/${name}.git`,
  githubRepo: `acme/${name}`,
  defaultBranch: "main",
  updatedAt: "2026-12-08T10:00:00Z",
});

export const OBSIDIAN = cloudProject(OBSIDIAN_ID, "obsidian");

export const DAYLIGHT = cloudProject(DAYLIGHT_ID, "daylight");

export const READY_VIEW = {
  kind: "ready",
  syncedAt: "2026-12-08T10:00:00Z",
  autoSync: true,
  entries: [
    {
      status: "installed",
      project: OBSIDIAN,
      localProjectId: "proj-obsidian",
      localPath: "/home/ada/code/obsidian",
    },
    { status: "available", project: DAYLIGHT, suggestedPath: "/home/ada/code/daylight" },
  ],
};

export const LOCAL_PROJECT: Project = {
  id: ProjectId.make("proj-daylight"),
  name: "daylight",
  path: "/home/ada/code/daylight",
  isGitRepo: true,
  isScratch: false,
  defaultBranch: "main",
  createdAt: "2026-12-08T10:00:00Z",
  updatedAt: "2026-12-08T10:00:00Z",
};

export const installRoute = (id: string) => `/api/cloud/projects/${encodeURIComponent(id)}/install`;
