import {
  TrendingUp as TrendingUpIcon,
  Calendar as CalendarIcon,
  Cloud as CloudIcon,
  Command as CommandIcon,
  Monitor as MonitorIcon,
  Microchip as MicrochipIcon,
  ChartBar as ChartBarIcon,
  Download as DownloadIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Keyboard as KeyboardIcon,
  Microphone as MicrophoneIcon,
  Paint as PaintIcon,
  Servers as ServersIcon,
  HardDrive as HardDriveIcon,
  Zap as ZapIcon,
  Cog as CogIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import { composerShortcutSearchTerms } from "@/lib/composerShortcutList.ts";
import { shortcutSearchTerms } from "@/lib/globalShortcutList.ts";

export const SECTION_IDS = [
  "general",
  "appearance",
  "usage",
  "performance",
  "shortcuts",
  "voice",
  "providers",
  "mcp",
  "stack",
  "schedules",
  "skills",
  "projects",
  "git",
  "updates",
  "backend",
  "cloud",
  "environments",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

interface GroupEntry {
  readonly id: string;
  readonly label: string;
  readonly keywords: ReadonlyArray<string>;
}

export interface SectionEntry {
  readonly id: SectionId;
  readonly label: string;
  readonly description: string;
  readonly icon: UiIcon;
  readonly keywords: ReadonlyArray<string>;
  readonly groups?: ReadonlyArray<GroupEntry>;
}

interface SectionGroup {
  readonly label: string;
  readonly sections: ReadonlyArray<SectionEntry>;
}

export const SETTINGS_GROUPS: ReadonlyArray<SectionGroup> = [
  {
    label: "Workspace",
    sections: [
      {
        id: "general",
        label: "General",
        description: "How the composer behaves and which model new threads start with.",
        icon: CogIcon,
        keywords: [],
        groups: [
          {
            id: "composer",
            label: "Composer",
            keywords: ["enter", "send", "newline", "steer", "queue"],
          },
          {
            id: "notifications",
            label: "Notifications",
            keywords: ["alert", "desktop notifications", "away"],
          },
          { id: "new-threads", label: "New threads", keywords: ["default model"] },
        ],
      },
      {
        id: "cloud",
        label: "Connect & Account",
        description: "Optional Scuttle Connect account, settings sync, and usage metrics.",
        icon: CloudIcon,
        keywords: [
          "connect",
          "scuttle connect",
          "cloud",
          "account",
          "sign in",
          "sync",
          "telemetry",
          "metrics",
          "privacy",
        ],
        groups: [
          {
            id: "account",
            label: "Account",
            keywords: [
              "sign in",
              "sign out",
              "login",
              "email",
              "password",
              "display name",
              "profile",
              "github",
            ],
          },
          { id: "sync", label: "Settings sync", keywords: ["sync", "devices", "backup"] },
          {
            id: "metrics",
            label: "Usage metrics",
            keywords: ["telemetry", "analytics", "privacy", "do not track", "opt out"],
          },
          {
            id: "danger",
            label: "Danger zone",
            keywords: ["delete account", "remove account", "danger"],
          },
        ],
      },
      {
        id: "environments",
        label: "Environments",
        description: "Remote machines linked to your Scuttle Connect account.",
        icon: MonitorIcon,
        keywords: [
          "environments",
          "pair",
          "pairing code",
          "link machine",
          "machine",
          "remote",
          "scuttle pair",
        ],
      },
      {
        id: "appearance",
        label: "Appearance",
        description: "Color theme, fonts, background effects, and motion.",
        icon: PaintIcon,
        keywords: [],
        groups: [
          {
            id: "theme",
            label: "Theme",
            keywords: [
              "dark",
              "light",
              "obsidian",
              "obsidian paper",
              "midnight",
              "nord",
              "espresso",
              "daylight",
              "paper",
            ],
          },
          {
            id: "typography",
            label: "Typography",
            keywords: [
              "font",
              "fonts",
              "sans",
              "serif",
              "display",
              "mono",
              "monospace",
              "inter",
              "geist",
              "lora",
              "hedvig",
              "jetbrains",
              "roboto",
            ],
          },
          {
            id: "background",
            label: "Background",
            keywords: [
              "backdrop",
              "backdrop style",
              "glyph art",
              "ascii",
              "dither",
              "bayer",
              "ripples",
              "pattern",
            ],
          },
          { id: "motion", label: "Motion", keywords: ["animation", "reduced motion"] },
        ],
      },
      {
        id: "usage",
        label: "Usage",
        description: "Token counts, cache efficiency, and per-model breakdown across harnesses.",
        icon: TrendingUpIcon,
        keywords: [
          "tokens",
          "usage",
          "cost",
          "cache",
          "spend",
          "claude",
          "codex",
          "antigravity",
          "opencode",
          "chart",
        ],
      },
      {
        id: "performance",
        label: "Performance",
        description: "Model scores, speed, cost, and outcomes by task category.",
        icon: ChartBarIcon,
        keywords: [
          "performance",
          "tracking",
          "telemetry",
          "disable",
          "overhead",
          "leaderboard",
          "score",
          "rating",
          "tok/s",
          "speed",
          "latency",
          "benchmark",
          "rework",
          "model",
        ],
      },
      {
        id: "shortcuts",
        label: "Shortcuts",
        description: "Keyboard shortcuts available across Scuttle.",
        icon: KeyboardIcon,
        keywords: [
          "keyboard",
          "hotkey",
          "keybinding",
          "shortcuts",
          "stop",
          "escape",
          "dictation",
          "reasoning effort",
          ...composerShortcutSearchTerms(),
          ...shortcutSearchTerms(),
        ],
      },
      {
        id: "voice",
        label: "Voice",
        description:
          "On-device dictation, speech models, dictionaries, and the dictation shortcut.",
        icon: MicrophoneIcon,
        keywords: [
          "voice",
          "speech",
          "dictation",
          "dictate",
          "microphone",
          "mic",
          "transcribe",
          "whisper",
          "parakeet",
          "model",
          "dictionary",
          "alias",
          "hotkey",
          "push to talk",
          "language",
          "translate",
        ],
      },
    ],
  },
  {
    label: "Agents",
    sections: [
      {
        id: "providers",
        label: "Providers",
        description: "Agent harnesses, launch settings, and enabled models.",
        icon: ZapIcon,
        keywords: [
          "claude",
          "codex",
          "opencode",
          "copilot",
          "antigravity",
          "binary",
          "launch",
          "models",
          "favorite",
          "star",
          "default",
        ],
      },
      {
        id: "mcp",
        label: "MCP servers",
        description: "External stdio and HTTP MCP servers attached across all providers.",
        icon: ServersIcon,
        keywords: [
          "mcp",
          "servers",
          "stdio",
          "http",
          "sse",
          "tools",
          "linear",
          "figma",
          "postgres",
          "external",
        ],
      },
      {
        id: "stack",
        label: "Model stack",
        description:
          "Map nano, small, medium, large, xlarge, max, design, panel, and council models globally, per project, or per bot.",
        icon: MicrochipIcon,
        keywords: [
          "astack",
          "tier",
          "nano",
          "small",
          "medium",
          "large",
          "xlarge",
          "max",
          "design",
          "panel",
          "council",
        ],
      },
      {
        id: "schedules",
        label: "Schedules",
        description: "Recurring cron jobs and one-shot scheduled agent prompts.",
        icon: CalendarIcon,
        keywords: ["cron", "schedule", "timer", "recurring", "automation", "jobs"],
      },
      {
        id: "skills",
        label: "Skills",
        description: "Turn on the built-in /scuttle:* skills and browse them.",
        icon: CommandIcon,
        keywords: [
          "astack",
          "scuttle:go",
          "scuttle:design",
          "slash",
          "playbook",
          "skill",
          "enable",
          "opt in",
          "productivity",
        ],
      },
      {
        id: "projects",
        label: "Projects",
        description: "Repositories and folders agents can work in.",
        icon: FolderIcon,
        keywords: ["repository", "repo", "folder", "branch", "git"],
      },
      {
        id: "git",
        label: "Git",
        description: "GitHub and GitLab accounts used for pull and merge requests.",
        icon: GitBranchIcon,
        keywords: [
          "github",
          "gitlab",
          "gh",
          "glab",
          "token",
          "oauth",
          "pull request",
          "merge request",
        ],
      },
    ],
  },
  {
    label: "System",
    sections: [
      {
        id: "updates",
        label: "Updates",
        description: "Update the desktop app, web app, and each provider CLI individually.",
        icon: DownloadIcon,
        keywords: [
          "update",
          "upgrade",
          "version",
          "release",
          "desktop",
          "web",
          "providers",
          "claude",
          "codex",
          "opencode",
          "copilot",
          "acp",
        ],
      },
      {
        id: "backend",
        label: "Backend",
        description: "Where Scuttle is running and the state of its local server.",
        icon: HardDriveIcon,
        keywords: [
          "server",
          "runtime",
          "version",
          "database",
          "desktop",
          "uptime",
          "port",
          "environment",
          "wsl",
        ],
      },
    ],
  },
];

export const ALL_SECTIONS = SETTINGS_GROUPS.flatMap((group) => group.sections);

export const DEFAULT_SECTION: SectionId = "general";

export const parseSectionId = (value: unknown): SectionId | undefined =>
  SECTION_IDS.find((id) => id === value);

const SECTION_ALIASES: Readonly<Record<string, SectionId>> = {
  models: "providers",
  connect: "cloud",
  environment: "backend",
};

/** Old and alternate section slugs, so saved links and bookmarks still land somewhere real. */
export const resolveSectionId = (value: unknown): SectionId =>
  parseSectionId(value) ??
  (typeof value === "string" ? SECTION_ALIASES[value] : undefined) ??
  DEFAULT_SECTION;

export const sectionById = (id: SectionId): SectionEntry => {
  const entry = ALL_SECTIONS.find((section) => section.id === id);
  if (entry === undefined) throw new Error(`Settings section "${id}" is missing from the nav.`);
  return entry;
};

export const settingsGroupAnchor = (section: SectionId, group: string): string => {
  if (sectionById(section).groups?.some((entry) => entry.id === group) !== true) {
    throw new Error(`Settings group "${group}" is missing from the "${section}" section.`);
  }

  return `settings-${section}-${group}`;
};

const normalizeQuery = (query: string) => query.trim().toLowerCase();

const mentions = (texts: ReadonlyArray<string>, q: string) =>
  texts.some((text) => text.toLowerCase().includes(q));

const findMatchingGroup = (section: SectionEntry, q: string) =>
  section.groups?.find((group) => mentions([group.label, ...group.keywords], q));

export const matchingGroupAnchor = (section: SectionEntry, query: string): string | undefined => {
  const q = normalizeQuery(query);
  if (q.length === 0) return undefined;

  const group = findMatchingGroup(section, q);

  return group === undefined ? undefined : settingsGroupAnchor(section.id, group.id);
};

export const filterSettingsGroups = (query: string): ReadonlyArray<SectionGroup> => {
  const q = normalizeQuery(query);
  if (q.length === 0) return SETTINGS_GROUPS;

  const matches = (section: SectionEntry) =>
    mentions([section.label, section.description, ...section.keywords], q) ||
    findMatchingGroup(section, q) !== undefined;

  return SETTINGS_GROUPS.map((group) =>
    group.label.toLowerCase().includes(q)
      ? group
      : { ...group, sections: group.sections.filter(matches) },
  ).filter((group) => group.sections.length > 0);
};
