import { Cog, EditOne, ListCheck, PanelLeftSolid, Search } from "@mynaui/icons-react";
import { ScuttleLogo } from "@web/components/ui/ScuttleLogo.tsx";

import { GhostIcon, ProjectIdenticon, SectionHeader } from "@/components/demo/parts";
import { ThreadRow } from "@/components/demo/ThreadRow";
import { NEW_THREAD_TITLE, PROJECT, SEED_THREADS } from "@/lib/demo/content";
import type { DemoState } from "@/lib/demo/story";
import { Collapse } from "@/lib/stageshow/motion/Collapse";

const AgentRow = () => (
  <div className="flex w-full items-center gap-2.5 rounded-row p-2">
    <span className="relative inline-flex shrink-0">
      <ProjectIdenticon name="Scuttle" size="lg" />
    </span>
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-body font-semibold text-fg">Scuttle</span>
        <span className="text-meta text-fg-muted tabular-nums">10h</span>
      </span>
      <span className="truncate text-label text-fg-muted">Tell Scuttle its purpose and goals</span>
    </span>
  </div>
);

export const SidebarHeader = () => (
  <div className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-2">
    <ScuttleLogo className="text-fg" />
    <div className="flex-1" />
    <GhostIcon icon={Search} />
    <GhostIcon icon={EditOne} target="new-thread" />
    <GhostIcon icon={PanelLeftSolid} />
  </div>
);

export const AppSidebar = ({ state }: { readonly state: DemoState }) => (
  <aside className="flex h-full w-[16.5rem] shrink-0 flex-col px-2 pt-2 pb-3">
    <SidebarHeader />
    <nav className="demo-nav-fade mt-5 flex min-h-0 flex-1 flex-col gap-6 overflow-hidden pt-2">
      <section>
        <SectionHeader>Agents</SectionHeader>
        <div className="mt-1">
          <AgentRow />
        </div>
      </section>
      <section>
        <SectionHeader>Threads</SectionHeader>
        <div className="mt-1 flex flex-col gap-0.5">
          <Collapse open={state.threadRow}>
            <div className="pb-0.5">
              <ThreadRow
                title={NEW_THREAD_TITLE}
                project={PROJECT}
                provider="claude"
                local
                selected={state.view === "thread"}
                settleTarget="settle-thread"
                status={state.working ? { kind: "running" } : { age: "now", kind: "idle" }}
              />
            </div>
          </Collapse>
          {SEED_THREADS.map((thread) => (
            <ThreadRow
              key={thread.id}
              title={thread.title}
              project={thread.project}
              provider={thread.provider}
              local={thread.local}
              status={thread.status}
            />
          ))}
        </div>
      </section>
    </nav>
    <div className="mt-2 flex h-9 items-center gap-2 pr-1 pl-2">
      <span className="grid size-6 place-items-center rounded-chip bg-avatar text-meta font-medium text-on-avatar">
        S
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-label text-fg-muted">
        <span className="size-1.5 shrink-0 rounded-full bg-success" />
        <span className="truncate">Local server</span>
      </span>
      <GhostIcon icon={ListCheck} />
      <GhostIcon icon={Cog} />
    </div>
  </aside>
);
