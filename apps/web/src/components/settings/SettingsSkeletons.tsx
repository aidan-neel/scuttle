import type { ModelPerformanceSummary } from "@scuttle/contracts";
import { SettingsRow } from "./primitives.tsx";

const SAMPLE_ACP_AGENTS = [
  {
    id: "cursor-agent",
    name: "Cursor Agent",
    version: "1.4.2",
    dist: "npx",
    description: "Autonomous coding agent with workspace editing, search, and terminal execution.",
  },
  {
    id: "goose",
    name: "Goose",
    version: "1.9.0",
    dist: "binary",
    description: "Extensible developer agent that connects to local tools and MCP servers.",
  },
  {
    id: "devin",
    name: "Devin CLI",
    version: "0.8.4",
    dist: "npx",
    description: "Interactive engineering harness for multi-file refactors and debugging.",
  },
] as const;

export function AcpRegistrySkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_ACP_AGENTS.map((agent) => (
        <div key={agent.id} className="flex items-start justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span skullet-block="" className="mt-0.5 size-7 shrink-0 rounded-chip" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium text-fg">{agent.name}</span>
                <span className="font-mono text-meta text-fg-muted">v{agent.version}</span>
                <span className="rounded-chip bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
                  {agent.dist}
                </span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-label text-fg-muted">{agent.description}</p>
            </div>
          </div>
          <span skullet-block="" className="h-6 w-16 shrink-0 rounded-chip" />
        </div>
      ))}
    </div>
  );
}

const SAMPLE_PROVIDERS = [
  { name: "Claude Code", version: "2.1.40", summary: "Ready · 6 models available" },
  { name: "Codex", version: "0.42.0", summary: "Ready · 4 models available" },
  { name: "Antigravity", version: "1.12.0", summary: "Ready · 5 models available" },
] as const;

export function ProvidersListSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_PROVIDERS.map((provider) => (
        <div key={provider.name} className="flex items-center gap-3 px-4 py-3">
          <span skullet-block="" className="size-4.5 shrink-0 rounded-[4px]" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-body font-medium text-fg">{provider.name}</span>
              <span className="font-mono text-meta text-fg-muted">v{provider.version}</span>
            </div>
            <div className="mt-0.5 text-label text-fg-muted">{provider.summary}</div>
          </div>
          <span skullet-block="" className="h-5 w-9 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

const SAMPLE_MCP_SERVERS = [
  { name: "linear", transport: "HTTP", scope: "Global", summary: "https://mcp.linear.app/mcp" },
  {
    name: "postgres",
    transport: "STDIO",
    scope: "scuttle",
    summary: "npx -y @modelcontextprotocol/server-postgres",
  },
] as const;

export function McpServersSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_MCP_SERVERS.map((server) => (
        <div key={server.name} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span skullet-block="" className="size-1.5 rounded-full" />
              <span className="font-mono text-body font-medium text-fg">{server.name}</span>
              <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
                {server.transport}
              </span>
              <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                {server.scope}
              </span>
            </div>
            <p className="mt-0.5 truncate font-mono text-meta text-fg-muted">{server.summary}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span skullet-block="" className="h-6 w-11 rounded-chip" />
            <span skullet-block="" className="h-5 w-9 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

const SAMPLE_SCHEDULES = [
  {
    name: "Nightly dependency audit",
    project: "scuttle",
    cadence: "Every day at 2:00 AM · Next in 4h · 12 runs",
  },
  {
    name: "Weekly issue triage",
    project: "desktop-shell",
    cadence: "Mondays at 9:00 AM · Next in 2d · 4 runs",
  },
] as const;

export function SchedulesListSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_SCHEDULES.map((item) => (
        <div key={item.name} className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span skullet-block="" className="size-1.5 rounded-full" />
              <span className="text-body text-fg">{item.name}</span>
              <span className="rounded-chip bg-fg/6 px-1.5 text-meta leading-5 text-fg-secondary">
                {item.project}
              </span>
            </div>
            <div className="mt-0.5 pl-3.5 text-label text-fg-muted">{item.cadence}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span skullet-block="" className="h-6 w-20 rounded-chip" />
            <span skullet-block="" className="h-5 w-9 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

const SAMPLE_SCHEDULE_RUNS = [
  { status: "Completed", age: "3h ago", duration: "1m 14s" },
  { status: "Completed", age: "1d ago", duration: "58s" },
  { status: "Completed", age: "2d ago", duration: "1m 05s" },
] as const;

export function ScheduleRunsSkeleton() {
  return (
    <ul aria-hidden className="space-y-0.5 py-1">
      {SAMPLE_SCHEDULE_RUNS.map((run) => (
        <li key={run.age} className="flex items-center gap-2 py-1 text-label">
          <span skullet-block="" className="size-1.5 rounded-full" />
          <span className="w-20 text-fg-secondary">{run.status}</span>
          <span className="w-16 text-fg-muted">{run.age}</span>
          <span className="w-14 text-fg-faint">{run.duration}</span>
          <div className="flex-1" />
          <span className="text-fg-secondary">Open thread</span>
        </li>
      ))}
    </ul>
  );
}

export function ProviderUpdatesSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_PROVIDERS.map((provider) => (
        <div key={provider.name} className="flex items-center gap-3 px-4 py-3">
          <span skullet-block="" className="size-7 shrink-0 rounded-chip" />
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="text-body font-medium text-fg">{provider.name}</span>
            <span className="font-mono text-meta text-fg-muted">v{provider.version}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span skullet-block="" className="h-4 w-20 rounded-chip" />
            <span skullet-block="" className="size-[1.375rem] rounded-chip" />
          </div>
        </div>
      ))}
    </div>
  );
}

const SAMPLE_SKILLS = [
  {
    command: "/scuttle:go",
    description: "End-to-end execution workflow for scoped feature and bugfix delivery.",
  },
  {
    command: "/scuttle:design",
    description: "Visual polish, layout hierarchy, typography, and motion craft review.",
  },
  {
    command: "/scuttle:tdd",
    description: "Write a focused regression test first, watch it fail, then implement the fix.",
  },
] as const;

export function SkillsListSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_SKILLS.map((skill) => (
        <div key={skill.command} className="flex flex-col gap-1 px-4 py-3">
          <code className="font-mono text-label font-medium text-fg">{skill.command}</code>
          <p className="text-label leading-[1.45] text-fg-muted">{skill.description}</p>
        </div>
      ))}
    </div>
  );
}

const SAMPLE_PROJECTS = [
  { name: "scuttle", branch: "main", meta: "Git repository · active 3m ago" },
  { name: "desktop-shell", branch: "main", meta: "Git repository · active 2h ago" },
] as const;

export function ProjectsListSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      {SAMPLE_PROJECTS.map((project) => (
        <div key={project.name} className="flex items-center gap-3 px-4 py-3">
          <span skullet-block="" className="size-6 shrink-0 rounded-chip" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-body font-medium text-fg">{project.name}</span>
              <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-meta text-fg-muted">
                {project.branch}
              </span>
            </div>
            <div className="text-label text-fg-muted">{project.meta}</div>
          </div>
          <span skullet-block="" className="h-6 w-20 rounded-chip" />
        </div>
      ))}
    </div>
  );
}

export function ServerStatusSkeleton() {
  return (
    <div aria-hidden className="divide-y divide-line">
      <SettingsRow title="Connection" control={<span className="text-label">Connected</span>} />
      <SettingsRow
        title="Server version"
        control={<span className="font-mono text-label">0.1.0</span>}
      />
      <SettingsRow title="Uptime" control={<span className="text-label">2h 14m</span>} />
      <SettingsRow title="Database" control={<span className="text-label">Ready</span>} />
    </div>
  );
}

export const SAMPLE_PERFORMANCE_SUMMARY: ModelPerformanceSummary = {
  generatedAt: "2026-11-28T00:00:00.000Z",
  days: 30,
  trackingEnabled: true,
  categories: ["coding", "review"],
  overall: [
    {
      providerId: "claude",
      model: "claude-opus-5-5",
      category: "all",
      attempts: 42,
      ratedCount: 18,
      passCount: 16,
      partialCount: 2,
      failCount: 0,
      passRate: 0.89,
      avgScore: 9.2,
      avgTokensPerSecond: 68.4,
      medianTokensPerSecond: 71.2,
      avgDurationMs: 14_200,
      avgCostUsd: 0.18,
      totalCostUsd: 7.56,
      reworkCounts: { none: 16, minor: 2, major: 0 },
      lastRunAt: "2026-11-28T00:00:00.000Z",
    },
    {
      providerId: "antigravity",
      model: "gemini-4-neon",
      category: "all",
      attempts: 29,
      ratedCount: 12,
      passCount: 10,
      partialCount: 2,
      failCount: 0,
      passRate: 0.83,
      avgScore: 8.9,
      avgTokensPerSecond: 94.6,
      medianTokensPerSecond: 98.1,
      avgDurationMs: 10_400,
      avgCostUsd: 0.11,
      totalCostUsd: 3.19,
      reworkCounts: { none: 10, minor: 2, major: 0 },
      lastRunAt: "2026-11-28T00:00:00.000Z",
    },
  ],
  byCategory: [],
  recentRuns: [],
  summaryLines: [],
};
