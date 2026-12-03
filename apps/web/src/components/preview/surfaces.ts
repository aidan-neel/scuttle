import {
  GitCommit as GitCommitIcon,
  GitPullRequest as GitPullRequestIcon,
  Globe as GlobeIcon,
} from "@mynaui/icons-react";
import type { GitRepoStatus } from "@scuttle/contracts";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import { type LaunchableSurface, SURFACE_KEYS } from "./sidebarModel.ts";

export interface SurfaceMeta {
  readonly id: LaunchableSurface;
  readonly label: string;
  readonly icon: UiIcon;
  readonly shortcut: string;
}

export const surfaceList = (forge: GitRepoStatus["forge"] | null): ReadonlyArray<SurfaceMeta> => [
  { id: "changes", label: "Changes", icon: GitCommitIcon, shortcut: SURFACE_KEYS.changes },
  {
    id: "requests",
    label: forge === "gitlab" ? "Merge requests" : "Pull requests",
    icon: GitPullRequestIcon,
    shortcut: SURFACE_KEYS.requests,
  },
  { id: "browser", label: "Browser", icon: GlobeIcon, shortcut: SURFACE_KEYS.browser },
];
