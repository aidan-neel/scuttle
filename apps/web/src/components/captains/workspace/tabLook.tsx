import {
  ChartLine as GoalsIcon,
  Chat as ChatIcon,
  Clock3 as LimitsIcon,
  FileText as PageIcon,
  Folder as FolderIcon,
  GitBranch as BranchIcon,
  GitDiff as DiffIcon,
  GitPullRequest as PullRequestIcon,
  Globe as GlobeIcon,
  HardDrive as ServicesIcon,
  Paint as PaintIcon,
  Plus as PlusIcon,
  Terminal as TerminalIcon,
} from "@mynaui/icons-react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { NeedsYouDiamond } from "@/components/captains/primitives";
import type { CaptainTab, CaptainTabKind } from "./tabModel.ts";

const TAB_ICONS: Record<Exclude<CaptainTabKind, "needs-you">, UiIcon> = {
  "new-tab": PlusIcon,
  preview: GlobeIcon,
  design: PaintIcon,
  terminal: TerminalIcon,
  files: FolderIcon,
  diff: DiffIcon,
  pr: PullRequestIcon,
  subagents: BranchIcon,
  goals: GoalsIcon,
  limits: LimitsIcon,
  pages: PageIcon,
  services: ServicesIcon,
  "side-chat": ChatIcon,
};

const TAB_LABELS: Record<CaptainTabKind, string> = {
  "new-tab": "New tab",
  "needs-you": "Needs you",
  preview: "Preview",
  design: "Design",
  terminal: "Terminal",
  files: "Files",
  diff: "Diff",
  pr: "Pull requests",
  subagents: "Subagents",
  goals: "Goals",
  limits: "Limits",
  pages: "Pages",
  services: "Services",
  "side-chat": "Side chat",
};

export const tabLabel = (tab: CaptainTab): string => {
  if (tab.kind === "pr" && tab.number !== null) return `#${tab.number}`;
  if (tab.kind === "diff" && tab.branch !== null) return tab.branch;
  if (tab.kind === "pages" && tab.title !== null) return tab.title;
  return TAB_LABELS[tab.kind];
};

export function TabGlyph({ kind }: { readonly kind: CaptainTabKind }) {
  if (kind === "needs-you") {
    return (
      <span className="grid size-[0.9375rem] shrink-0 place-items-center">
        <NeedsYouDiamond />
      </span>
    );
  }
  return <Icon icon={TAB_ICONS[kind]} className="size-[0.9375rem] shrink-0" />;
}
