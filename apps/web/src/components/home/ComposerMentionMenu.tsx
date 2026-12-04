import { Chat as ChatIcon, Folder as FolderIcon, Users as UsersIcon } from "@mynaui/icons-react";
import type { Agent, DirectoryEntry, Thread } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { isAgentThread } from "@/lib/agentState.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { FALLBACK_TIER, queryTier, rankByQuery } from "@/lib/queryRank.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { FileBadgeMark } from "./ComposerEmbedNode.tsx";
import type { PaletteContent, PaletteItem } from "./ComposerPalette.tsx";
import { type ComposerEmbed, createContextEmbed } from "./composerEmbeds.ts";
import { resolveFileSearch, useFolderListings } from "./useFolderListings.ts";

export type MentionView =
  | { readonly kind: "root" }
  | { readonly kind: "agents" }
  | { readonly kind: "threads" }
  | { readonly kind: "files"; readonly dir: string };

interface MentionContentOptions {
  readonly view: MentionView;
  readonly query: string;
  readonly filesRoot: string | undefined;
  readonly enabled: boolean;
  readonly drill: (view: MentionView) => void;
  readonly embed: (embed: ComposerEmbed) => void;
}

const RECENT_LIMIT = 3;
const SEARCH_LIMIT = 6;

const relativePath = (root: string, path: string) =>
  path.startsWith(root) ? path.slice(root.length).replace(/^[/\\]+/, "") : path;

const rankAgents = (agents: ReadonlyArray<Agent>, query: string) =>
  rankByQuery(agents, query, (agent) => queryTier([agent.name], query));

const rankThreads = (threads: ReadonlyArray<Thread>, query: string) =>
  rankByQuery(threads, query, (thread) => queryTier([thread.title], query));

const rankEntries = (entries: ReadonlyArray<DirectoryEntry>, name: string) =>
  rankByQuery(entries, name, (entry) => queryTier([entry.name], name));

export function useMentionContent({
  view,
  query,
  filesRoot,
  enabled,
  drill,
  embed,
}: MentionContentOptions): PaletteContent {
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const currentThreadId = useWorkspaceSelector((s) => s.activeThreadId);
  const rootQuery = view.kind === "root" ? query : "";
  const listings = useFolderListings(enabled, (current) => {
    if (view.kind === "files") return view.dir;
    const search = resolveFileSearch(filesRoot, rootQuery, current);

    return search.kind === "pending" ? search.dir : null;
  });
  const fileSearch = enabled
    ? resolveFileSearch(filesRoot, rootQuery, listings)
    : ({ kind: "off" } as const);

  const plainThreads = threads.filter(
    (thread) => thread.id !== currentThreadId && !isAgentThread(agents, thread.id),
  );

  const agentItem = (agent: Agent): PaletteItem => ({
    id: `agent:${agent.id}`,
    label: agent.name,
    description: agent.purpose || agent.projectName,
    leading: <BotIdenticon avatar={botAvatarFor(agent)} size="sm" className="shrink-0" />,
    onSelect: () =>
      embed(
        createContextEmbed({
          target: "agent",
          ref: agent.id,
          label: agent.name,
          subtitle: agent.purpose || agent.projectName,
        }),
      ),
  });

  const threadItem = (thread: Thread): PaletteItem => ({
    id: `thread:${thread.id}`,
    label: thread.title,
    description: `${thread.projectName} · ${formatRelativeAge(thread.updatedAt)}`,
    icon: ChatIcon,
    onSelect: () =>
      embed(
        createContextEmbed({
          target: "thread",
          ref: thread.id,
          label: thread.title,
          subtitle: thread.projectName,
        }),
      ),
  });

  const categories: ReadonlyArray<PaletteItem> = [
    {
      id: "category:agents",
      label: "Bots",
      description: "Hand work to a bot",
      icon: UsersIcon,
      drill: true,
      onSelect: () => drill({ kind: "agents" }),
    },
    {
      id: "category:threads",
      label: "Threads",
      description: "Reference another thread",
      icon: ChatIcon,
      drill: true,
      onSelect: () => drill({ kind: "threads" }),
    },
    ...(filesRoot === undefined
      ? []
      : [
          {
            id: "category:files",
            label: "Files",
            description: "Files and folders in this workspace",
            icon: FolderIcon,
            drill: true,
            onSelect: () => drill({ kind: "files", dir: filesRoot }),
          },
        ]),
  ];

  const back = () => drill({ kind: "root" });

  const folderEmbedItem = (path: string, relativeDir: string): PaletteItem => ({
    id: `folder-use:${path}`,
    label: `${relativeDir}/`,
    icon: FolderIcon,
    hint: "folder",
    onSelect: () =>
      embed(createContextEmbed({ target: "folder", ref: path, label: `${relativeDir}/` })),
  });

  const folderItem = (entry: DirectoryEntry): PaletteItem => ({
    id: `folder:${entry.path}`,
    label: entry.name,
    icon: FolderIcon,
    drill: true,
    onSelect: () => drill({ kind: "files", dir: entry.path }),
  });

  const fileItem = (root: string, entry: DirectoryEntry): PaletteItem => {
    const path = relativePath(root, entry.path);
    return {
      id: `file:${entry.path}`,
      label: entry.name,
      leading: (
        <span className="flex w-3.5 shrink-0 justify-center">
          <FileBadgeMark name={entry.name} className="shrink-0" />
        </span>
      ),
      onSelect: () =>
        embed(createContextEmbed({ target: "file", ref: entry.path, label: path, path })),
    };
  };

  switch (view.kind) {
    case "root": {
      if (query.length === 0) {
        const recent = [
          ...agents.map((agent) => ({ at: agent.updatedAt, item: agentItem(agent) })),
          ...plainThreads.map((thread) => ({ at: thread.updatedAt, item: threadItem(thread) })),
        ]
          .toSorted((a, b) => b.at.localeCompare(a.at))
          .slice(0, RECENT_LIMIT)
          .map((entry) => entry.item);
        return {
          label: "Mention",
          sections: [{ label: "Recent", items: recent }, { items: categories }],
          emptyText: "Nothing to mention yet",
        };
      }
      const rankedBots = rankAgents(agents, query);
      const rankedThreads = rankThreads(plainThreads, query);
      const rankedFiles =
        fileSearch.kind === "ready"
          ? rankEntries(fileSearch.entries, fileSearch.name)
          : { items: [], bestTier: null };
      const botMatches = rankedBots.items.slice(0, SEARCH_LIMIT).map(agentItem);
      const threadMatches = rankedThreads.items.slice(0, SEARCH_LIMIT).map(threadItem);
      const fileMatches =
        filesRoot === undefined
          ? []
          : rankedFiles.items.slice(0, SEARCH_LIMIT).map((entry) => {
              const path = relativePath(filesRoot, entry.path);
              return entry.kind === "file"
                ? { ...fileItem(filesRoot, entry), label: path }
                : folderEmbedItem(entry.path, path);
            });
      const categoryMatches = categories.filter((item) => queryTier([item.label], query) !== null);
      const nothingElse =
        botMatches.length === 0 && threadMatches.length === 0 && categoryMatches.length === 0;
      const matchSections = [
        { label: "Bots", items: botMatches, tier: rankedBots.bestTier },
        { label: "Threads", items: threadMatches, tier: rankedThreads.bestTier },
        { label: "Files", items: fileMatches, tier: rankedFiles.bestTier },
      ]
        .toSorted((a, b) => (a.tier ?? FALLBACK_TIER) - (b.tier ?? FALLBACK_TIER))
        .map(({ label, items }) => ({ label, items }));

      return {
        label: "Mention",
        loading: fileSearch.kind === "pending" && nothingElse,
        sections: [...matchSections, { items: categoryMatches }],
        emptyText: "No matches",
      };
    }
    case "agents":
      return {
        label: "Bots",
        title: "Bots",
        onBack: back,
        sections: [{ items: rankAgents(agents, query).items.map(agentItem) }],
        emptyText: agents.length === 0 ? "No bots yet" : "No matching bots",
      };
    case "threads":
      return {
        label: "Threads",
        title: "Threads",
        onBack: back,
        sections: [{ items: rankThreads(plainThreads, query).items.map(threadItem) }],
        emptyText: plainThreads.length === 0 ? "No threads yet" : "No matching threads",
      };
    case "files": {
      const root = filesRoot ?? view.dir;
      const relativeDir = relativePath(root, view.dir);
      const current = listings[view.dir];
      const separator = Math.max(view.dir.lastIndexOf("/"), view.dir.lastIndexOf("\\"));
      const parent = view.dir.slice(0, Math.max(separator, root.length));
      const useFolder: ReadonlyArray<PaletteItem> =
        relativeDir.length === 0 || query.length > 0
          ? []
          : [{ ...folderEmbedItem(view.dir, relativeDir), label: `Use ${relativeDir}/` }];
      const isLoading = current === undefined || current.kind === "loading";
      const entries = current?.kind === "loaded" ? current.entries : [];
      return {
        label: "Files",
        title: relativeDir.length === 0 ? "Files" : `Files / ${relativeDir}`,
        onBack: relativeDir.length === 0 ? back : () => drill({ kind: "files", dir: parent }),
        loading: isLoading,
        sections: [
          { items: useFolder },
          {
            items: rankEntries(entries, query).items.map((entry) =>
              entry.kind === "file" ? fileItem(root, entry) : folderItem(entry),
            ),
          },
        ],
        emptyText: current?.kind === "failed" ? current.message : "Nothing here",
      };
    }
  }
}
