import type { IdenticonStyle, ThreadRuntime } from "@scuttle/contracts";
import { Skeleton } from "skullet/react";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { cn } from "@/lib/utils.ts";

export interface ConversationSkeletonHeader {
  readonly name: string;
  readonly identiconStyle?: IdenticonStyle | undefined;
}

export interface ConversationSkeletonFooter {
  readonly runtime?: ThreadRuntime | undefined;
  readonly branch?: string | undefined;
  readonly modelLabel?: string | undefined;
}

export function SkulletSampleMarker() {
  return <span skullet-own="" hidden />;
}

export function ConversationPageSkeleton({
  showBreadcrumb: _showBreadcrumb = true,
  header,
  footer,
}: {
  readonly showBreadcrumb?: boolean;
  readonly header?: ConversationSkeletonHeader | "placeholder" | undefined;
  readonly footer?: ConversationSkeletonFooter | undefined;
}) {
  const runtimeLabel = footer?.runtime === "worktree" ? "Worktree" : "Local";
  const branchLabel = footer?.branch ?? "main";
  const modelLabel = footer?.modelLabel ?? "Claude Opus 5.5 High";

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <SkulletSampleMarker />
      <div className="flex-1 overflow-y-auto px-4 pt-8 pb-10 [scrollbar-gutter:stable_both-edges]">
        <div className="mx-auto w-full max-w-composer space-y-8">
          {header === "placeholder" ? (
            <header className="flex flex-col items-center pt-2 pb-7 text-center">
              <span skullet-block="" className="size-16 rounded-dialog" />
              <h2 className="mt-3 font-display text-[1.375rem] leading-tight font-medium tracking-tight text-fg">
                Workspace agent
              </h2>
              <div className="mt-2 flex items-center justify-center gap-4 text-label">
                <span className="font-medium text-input">View Agent</span>
              </div>
            </header>
          ) : (
            header !== undefined && (
              <header skullet-own="" className="flex flex-col items-center pt-2 pb-7 text-center">
                <Identicon
                  name={header.name}
                  style={header.identiconStyle}
                  size="xl"
                  className="size-16 rounded-dialog"
                />
                <h2 className="mt-3 font-display text-[1.375rem] leading-tight font-medium tracking-tight text-fg">
                  {header.name}
                </h2>
                <div className="mt-2 flex items-center justify-center gap-4 text-label">
                  <span className="font-medium text-input">View Agent</span>
                </div>
              </header>
            )
          )}
          <div className="flex justify-end">
            <div className="max-w-[78%] rounded-composer bg-panel px-4 py-2.5 text-prompt text-fg">
              Migrate the loading placeholders to layout-matched skeletons across all views.
            </div>
          </div>

          <div className="space-y-3">
            <div className="text-label text-fg-muted">Worked for 6s</div>
            <div className="space-y-2 text-body leading-[1.6] text-fg">
              <p>
                Updated the root provider theme tokens and migrated the thread, agent, git, and
                skill detail loading boundaries so every surface holds its layout while fetching.
              </p>
              <p>
                Each loading boundary measures realistic sample structure and transitions cleanly
                into the live content once the response lands.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="shrink-0 px-4 pt-0 pb-6">
        <div className="mx-auto w-full max-w-composer">
          <div
            skullet-block=""
            className="h-[5.625rem] w-full rounded-composer bg-panel shadow-composer"
          />
          <div className="flex min-h-7 items-center justify-between px-1 pt-1.5">
            <div className="flex items-center gap-3">
              <span className="text-label text-fg-muted">{runtimeLabel}</span>
              <span className="text-label text-fg-muted">{branchLabel}</span>
            </div>
            <span className="text-label text-fg-secondary">{modelLabel}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

export function RoutePendingSkeleton() {
  return (
    <Skeleton loading label="Loading view" className="skullet-fill">
      <ConversationPageSkeleton />
    </Skeleton>
  );
}

const SAMPLE_PINNED_AGENTS = [
  "Architect",
  "Reviewer",
  "Builder",
  "Researcher",
  "Planner",
  "Designer",
  "Debugger",
  "Tester",
] as const;

const SAMPLE_AGENT_ROWS = [
  { name: "Architect", age: "2m", summary: "Refining API boundaries and schema contracts" },
  { name: "Reviewer", age: "18m", summary: "Checking edge cases in streaming state updates" },
  { name: "Builder", age: "1h", summary: "Implementing workspace sync and optimistic turns" },
  { name: "Designer", age: "3h", summary: "Auditing typography scale and spacing rhythm" },
  { name: "Debugger", age: "5h", summary: "Tracing WebSocket reconnect edge cases" },
  { name: "Planner", age: "1d", summary: "Drafting multi-step migration checklist" },
  { name: "Tester", age: "2d", summary: "Expanding regression coverage for state reducers" },
  { name: "Scout", age: "4d", summary: "Indexing workspace routes and module boundaries" },
] as const;

export function SidebarAgentListSkeleton({
  pinnedCount = 0,
  unpinnedCount = 2,
}: {
  readonly pinnedCount?: number;
  readonly unpinnedCount?: number;
}) {
  const pinned = SAMPLE_PINNED_AGENTS.slice(0, Math.max(0, pinnedCount));
  const unpinned = SAMPLE_AGENT_ROWS.slice(0, Math.max(0, unpinnedCount));

  return (
    <div aria-hidden>
      <SkulletSampleMarker />
      {pinned.length > 0 && (
        <ul className="mt-1.5 mb-2 flex flex-wrap justify-center gap-2">
          {pinned.map((name) => (
            <li key={name}>
              <div className="flex w-21 flex-col items-center gap-1.5 rounded-card bg-fg/4 p-2 text-center">
                <span skullet-block="" className="size-14 shrink-0 rounded-canvas" />
                <span className="w-full truncate text-label font-semibold text-fg">{name}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-0.5 flex flex-col gap-px">
        {unpinned.map((item) => (
          <li key={item.name} className="flex items-center gap-2.5 rounded-row p-2">
            <span skullet-block="" className="size-8 shrink-0 rounded-row" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-body font-semibold text-fg">
                  {item.name}
                </span>
                <span className="shrink-0 text-meta text-fg-muted tabular-nums">{item.age}</span>
              </span>
              <span className="truncate text-label text-fg-muted">{item.summary}</span>
            </span>
          </li>
        ))}
        {pinned.length === 0 && unpinned.length === 0 && (
          <li className="px-2 py-2 text-label text-fg-muted">
            No agents yet. Press + to create one.
          </li>
        )}
      </ul>
    </div>
  );
}

const SAMPLE_THREAD_ROWS = [
  { title: "Optimistic skeleton loading across views", project: "scuttle", age: "3m" },
  { title: "Fix streaming turn scroll anchoring", project: "scuttle", age: "24m" },
  { title: "Add model tier overrides per project", project: "desktop-shell", age: "2h" },
  { title: "Polish keyboard shortcuts in search", project: "scuttle", age: "5h" },
  { title: "Refactor git status polling interval", project: "scuttle", age: "1d" },
  { title: "Update desktop window inset handling", project: "desktop-shell", age: "2d" },
  { title: "Improve voice dictation audio resampling", project: "scuttle", age: "3d" },
  { title: "Add token usage chart tooltips", project: "scuttle", age: "4d" },
  { title: "Clean up stale MCP server subscriptions", project: "scuttle", age: "5d" },
  { title: "Verify markdown code block highlighting", project: "scuttle", age: "6d" },
] as const;

export function SidebarThreadListSkeleton({ count = 4 }: { readonly count?: number }) {
  const rows = SAMPLE_THREAD_ROWS.slice(0, Math.max(0, count));

  return (
    <>
      <SkulletSampleMarker />
      <ul aria-hidden className="mt-0.5 flex flex-col gap-px">
        {rows.map((item) => (
          <li
            key={item.title}
            className="flex h-14 flex-col justify-center gap-[0.3125rem] rounded-row px-2"
          >
            <span className="flex h-5 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-body text-fg-secondary">
                {item.title}
              </span>
              <span className="shrink-0 text-meta text-fg-muted tabular-nums">{item.age}</span>
            </span>
            <span className="flex h-4 items-center gap-1.5">
              <span skullet-block="" className="size-4 shrink-0 rounded-[0.25rem]" />
              <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
                {item.project}
              </span>
              <span skullet-block="" className="size-3 shrink-0 rounded-[3px]" />
              <span skullet-block="" className="size-3.5 shrink-0 rounded-[3px]" />
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

const SETTINGS_NAV_SAMPLE = [
  { label: "Workspace", items: ["General", "Appearance", "Usage", "Shortcuts"] },
  { label: "Agents", items: ["Providers", "MCP servers", "Model stack", "Skills"] },
] as const;

export function SettingsSidebarSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div skullet-block="" className="h-8 w-full rounded-control" />
      <div className="flex flex-1 flex-col gap-4 pt-1">
        {SETTINGS_NAV_SAMPLE.map((group) => (
          <div key={group.label} className="flex flex-col gap-px">
            <div className="px-2 pb-1 text-meta font-medium text-fg-muted">{group.label}</div>
            {group.items.map((item) => (
              <div key={item} className="flex h-8 items-center gap-2.5 rounded-row px-2">
                <span skullet-block="" className="size-4 shrink-0 rounded-[4px]" />
                <span className="text-body text-fg-muted">{item}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function DrawerSkeletonFallback({ label = "Loading details" }: { readonly label?: string }) {
  return (
    <aside className="relative z-20 flex h-full w-[min(36rem,calc(100vw-4rem))] shrink-0 flex-col border-l border-line bg-canvas shadow-dialog">
      <Skeleton loading label={label} className="skullet-fill">
        <SkulletSampleMarker />
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
          <span skullet-block="" className="size-4 rounded-[4px]" />
          <span className="font-mono text-label text-fg-muted">ISS-42</span>
          <span className="flex-1 truncate text-label text-fg">
            Improve optimistic skeleton states across views
          </span>
        </div>
        <div className="flex-1 space-y-5 p-5">
          <div className="space-y-2">
            <div className="text-[1.25rem] font-semibold text-fg">
              Improve optimistic skeleton states across views
            </div>
            <div className="text-meta text-fg-muted">ISS-42 · 2h ago · Created by you</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <span skullet-block="" className="h-7 w-24 rounded-control" />
            <span skullet-block="" className="h-7 w-24 rounded-control" />
            <span skullet-block="" className="h-7 w-28 rounded-control" />
          </div>
          <div className="space-y-2 border-t border-line pt-4 text-body text-fg">
            <p>
              Render layout-matched skeletons immediately while background queries resolve so every
              drawer and panel feels instant.
            </p>
            <p>
              Keep transitions smooth with zero layout shift between placeholder and live content.
            </p>
          </div>
        </div>
      </Skeleton>
    </aside>
  );
}

const PLACEHOLDER = "bg-fg/[0.06]";
const PLACEHOLDER_WIDTHS = [
  "w-[58%]",
  "w-[42%]",
  "w-[66%]",
  "w-[36%]",
  "w-[51%]",
  "w-[61%]",
  "w-[45%]",
  "w-[55%]",
] as const;

export function PlaceholderRows({ count }: { readonly count: number }) {
  return (
    <div aria-hidden>
      {PLACEHOLDER_WIDTHS.slice(0, count).map((width) => (
        <div key={width} className="flex h-8 items-center gap-2.5 px-2">
          <span className={cn("size-4 shrink-0 rounded-[0.25rem]", PLACEHOLDER)} />
          <span className={cn("h-2.5 rounded-full", PLACEHOLDER, width)} />
        </div>
      ))}
    </div>
  );
}

const PlaceholderGroupLabel = ({ children }: { readonly children: string }) => (
  <div className="flex h-7 items-center px-2 text-meta font-medium text-fg-muted">{children}</div>
);

export function SearchInitialSkeleton() {
  return (
    <div aria-hidden className="space-y-1.5">
      <div>
        <PlaceholderGroupLabel>Threads</PlaceholderGroupLabel>
        <PlaceholderRows count={3} />
      </div>
      <div>
        <PlaceholderGroupLabel>Projects</PlaceholderGroupLabel>
        <PlaceholderRows count={2} />
      </div>
    </div>
  );
}

export function SearchMessagesSkeleton() {
  return (
    <div aria-hidden>
      {PLACEHOLDER_WIDTHS.slice(0, 3).map((width) => (
        <div key={width} className="flex items-center gap-2.5 px-2 py-1.5">
          <span className={cn("size-4 shrink-0 rounded-[0.25rem]", PLACEHOLDER)} />
          <div className="min-w-0 flex-1 space-y-1.5 py-0.5">
            <span className={cn("block h-2.5 rounded-full", PLACEHOLDER, width)} />
            <span className={cn("block h-2 w-[78%] rounded-full", PLACEHOLDER)} />
          </div>
        </div>
      ))}
    </div>
  );
}
