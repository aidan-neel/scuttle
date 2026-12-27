import {
  Cog as CogIcon,
  ListCheck as ListCheckIcon,
  SearchCheck as SearchCheckIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";

type PageDestination =
  | { readonly to: "/issues" }
  | { readonly to: "/reviews" }
  | { readonly to: "/settings/$section"; readonly params: { readonly section: "general" } };

export interface SearchPage {
  readonly id: "issues" | "reviews" | "settings";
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
    id: "reviews",
    label: "Reviews",
    icon: SearchCheckIcon,
    terms: ["reviews", "code review"],
    destination: { to: "/reviews" },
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
