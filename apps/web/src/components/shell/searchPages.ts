import {
  Cog as CogIcon,
  Command as CommandIcon,
  GitPullRequest as GitPullRequestIcon,
  ListCheck as ListCheckIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";

type PageDestination =
  | { readonly to: "/issues" }
  | { readonly to: "/pulls" }
  | { readonly to: "/skills" }
  | { readonly to: "/settings/$section"; readonly params: { readonly section: "general" } };

export interface SearchPage {
  readonly id: "issues" | "pulls" | "skills" | "settings";
  readonly label: string;
  readonly icon: UiIcon;
  readonly terms: ReadonlyArray<string>;
  readonly destination: PageDestination;
}

const SEARCH_PAGES: ReadonlyArray<SearchPage> = [
  {
    id: "issues",
    label: "Issues",
    icon: ListCheckIcon,
    terms: ["issues"],
    destination: { to: "/issues" },
  },
  {
    id: "pulls",
    label: "Pull requests",
    icon: GitPullRequestIcon,
    terms: ["pull requests", "pulls", "prs"],
    destination: { to: "/pulls" },
  },
  {
    id: "skills",
    label: "Skills",
    icon: CommandIcon,
    terms: ["skills", "astack", "fleet", "hub"],
    destination: { to: "/skills" },
  },
  {
    id: "settings",
    label: "Settings",
    icon: CogIcon,
    terms: ["settings", "preferences"],
    destination: { to: "/settings/$section", params: { section: "general" } },
  },
];

const MIN_QUERY_LENGTH = 3;

/** The screens a ⌘K query names, so a keyboard user can jump to them. */
export const matchSearchPages = (query: string): ReadonlyArray<SearchPage> => {
  const q = query.trim().toLowerCase();
  if (q.length < MIN_QUERY_LENGTH) return [];

  return SEARCH_PAGES.filter((page) => page.terms.some((term) => term.startsWith(q)));
};
