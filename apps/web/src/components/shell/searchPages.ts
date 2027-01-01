import {
  Aperture as LensIcon,
  Cloud as ConnectIcon,
  Cog as CogIcon,
  EditOne as NewThreadIcon,
  LayersThree as ModelStackIcon,
  GitPullRequest as PullRequestIcon,
  Kanban as WorkIcon,
  Mobile as DevicesIcon,
  ListCheck as ListCheckIcon,
  Paint as DesignIcon,
  Puzzle as SkillsIcon,
  SearchCheck as SearchCheckIcon,
  Terminal as SshIcon,
  Users as AgentsIcon,
  Zap as AutomationsIcon,
} from "@mynaui/icons-react";
import type { SectionId } from "@/components/settings/sections.ts";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import type { StackSearch } from "@/lib/stackView.ts";

export type SearchPageTarget =
  | {
      readonly kind: "page";
      readonly to: "/" | "/work" | "/agents" | "/reviews" | "/issues" | "/pulls" | "/automations";
    }
  | { readonly kind: "agent-stack"; readonly search: StackSearch }
  | { readonly kind: "settings"; readonly section: SectionId }
  | { readonly kind: "lens-capture" }
  | { readonly kind: "design-canvas" };

export interface SearchPage {
  readonly id: string;
  readonly label: string;
  readonly icon: UiIcon;
  readonly terms: ReadonlyArray<string>;
  readonly target: SearchPageTarget;
}

const PRIMARY_PAGES: ReadonlyArray<SearchPage> = [
  {
    id: "new-thread",
    label: "New thread",
    icon: NewThreadIcon,
    terms: ["new thread", "home"],
    target: { kind: "page", to: "/" },
  },
  {
    id: "work",
    label: "Work",
    icon: WorkIcon,
    terms: ["work", "board", "crew", "inbox", "needs you", "blocked"],
    target: { kind: "page", to: "/work" },
  },
  {
    id: "agents",
    label: "Agents",
    icon: AgentsIcon,
    terms: ["agents", "orchestrators"],
    target: { kind: "page", to: "/agents" },
  },
  {
    id: "reviews",
    label: "Reviews",
    icon: SearchCheckIcon,
    terms: ["reviews", "code review"],
    target: { kind: "page", to: "/reviews" },
  },
  {
    id: "pulls",
    label: "Pull requests",
    icon: PullRequestIcon,
    terms: ["pull requests", "prs"],
    target: { kind: "page", to: "/pulls" },
  },
  {
    id: "agent-stack-instructions",
    label: "Agent instructions",
    icon: SkillsIcon,
    terms: ["agent instructions", "instructions", "standards", "model instructions"],
    target: { kind: "agent-stack", search: { view: "instructions" } },
  },
  {
    id: "agent-stack-sync",
    label: "Harness sync",
    icon: SkillsIcon,
    terms: ["harness", "sync"],
    target: { kind: "agent-stack", search: { view: "sync" } },
  },
  {
    id: "settings",
    label: "Settings",
    icon: CogIcon,
    terms: ["settings", "preferences"],
    target: { kind: "settings", section: "general" },
  },
];

/** Every screen and action that is off the sidebar. */
export const SEARCH_TOOLS: ReadonlyArray<SearchPage> = [
  {
    id: "issues",
    label: "Issues",
    icon: ListCheckIcon,
    terms: ["issues"],
    target: { kind: "page", to: "/issues" },
  },
  {
    id: "automations",
    label: "Automations",
    icon: AutomationsIcon,
    terms: ["automations", "schedules"],
    target: { kind: "page", to: "/automations" },
  },
  {
    id: "agent-stack",
    label: "Agent stack",
    icon: SkillsIcon,
    terms: ["agent stack", "stack", "skills"],
    target: { kind: "agent-stack", search: {} },
  },
  {
    id: "model-stack",
    label: "Model stack",
    icon: ModelStackIcon,
    terms: ["model stack", "models", "stack", "providers"],
    target: { kind: "settings", section: "providers" },
  },
  {
    id: "lens",
    label: "Lens",
    icon: LensIcon,
    terms: ["lens", "capture", "screenshot"],
    target: { kind: "lens-capture" },
  },
  {
    id: "design-canvas",
    label: "Design canvas",
    icon: DesignIcon,
    terms: ["design canvas", "canvas"],
    target: { kind: "design-canvas" },
  },
  {
    id: "ssh",
    label: "SSH and hatch",
    icon: SshIcon,
    terms: ["ssh", "hatch", "environments", "remote"],
    target: { kind: "settings", section: "environments" },
  },
  {
    id: "connect",
    label: "Connect",
    icon: ConnectIcon,
    terms: ["connect", "cloud"],
    target: { kind: "settings", section: "cloud" },
  },
  {
    id: "devices",
    label: "Devices",
    icon: DevicesIcon,
    terms: ["devices", "simulators"],
    target: { kind: "settings", section: "devices" },
  },
];

const SEARCH_PAGES = [...PRIMARY_PAGES, ...SEARCH_TOOLS];

const MIN_QUERY_LENGTH = 3;

/** The screens and tools a ⌘K query names. */
export const matchSearchPages = (query: string): ReadonlyArray<SearchPage> => {
  const q = query.trim().toLowerCase();
  if (q.length < MIN_QUERY_LENGTH) return [];

  return SEARCH_PAGES.filter((page) =>
    [page.label.toLowerCase(), ...page.terms].some((term) => term.startsWith(q)),
  );
};

export const TOOL_COLUMNS = 3;

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -TOOL_COLUMNS,
  ArrowDown: TOOL_COLUMNS,
};

interface ToolGrid {
  readonly start: number;
  readonly count: number;
}

/** Where an arrow key lands from inside the tools grid, or null when the grid has no say in it. */
export const stepInToolGrid = (key: string, active: number, grid: ToolGrid): number | null => {
  const step = ARROW_STEPS[key];
  const at = active - grid.start;
  if (step === undefined || at < 0 || at >= grid.count) return null;
  const next = at + step;
  if (next >= 0 && next < grid.count) return grid.start + next;
  if (key === "ArrowUp") return grid.start - 1;
  if (key === "ArrowDown") return grid.start + grid.count;
  return active;
};
