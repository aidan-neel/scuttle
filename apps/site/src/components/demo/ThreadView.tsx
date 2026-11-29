import { Check, GitPullRequest, PanelRightSolid, Rewind, Stop } from "@mynaui/icons-react";
import { Icon } from "@web/components/ui/Icon.tsx";

import { AsciiBar } from "@/components/ascii/AsciiBar";
import { Composer } from "@/components/demo/Composer";
import { DiffCard } from "@/components/demo/DiffCard";
import { GhostIcon, ProjectIdenticon } from "@/components/demo/parts";
import { SidePane } from "@/components/demo/SidePane";
import { WorkProgress } from "@/components/demo/WorkProgress";
import { NEW_THREAD_TITLE, PR, PROJECT } from "@/lib/demo/content";
import { ANSWER, PROMPT } from "@/lib/demo/story";
import type { DemoState } from "@/lib/demo/story";
import type { Layout } from "@/lib/stageshow/fit";
import { Collapse } from "@/lib/stageshow/motion/Collapse";
import { Roll } from "@/lib/stageshow/motion/Roll";
import { Stream } from "@/lib/stageshow/motion/Stream";

const ChangesPill = ({
  state,
  compact,
}: {
  readonly state: DemoState;
  readonly compact: boolean;
}) => (
  <span
    data-target="changes-pill"
    data-cursor="hand"
    data-open={state.pane || undefined}
    className={`demo-press inline-flex h-7 shrink-0 items-center gap-1.5 rounded-row px-2 text-label transition-[opacity,background-color,color] duration-200 data-hover:bg-(--wash) data-open:bg-(--wash) data-open:text-fg ${
      state.diff
        ? "text-fg-secondary opacity-100"
        : "pointer-events-none text-fg-secondary opacity-0"
    }`}
  >
    <Icon icon={GitPullRequest} className="size-[0.9375rem] text-success" />
    <span className="whitespace-nowrap">
      {compact ? `PR #${PR.number}` : `Changes · PR #${PR.number}`}
    </span>
    <AsciiBar
      progress={state.checksPassed ? 1 : 2 / 3}
      cells={compact ? 4 : 6}
      label="Checks passed"
      className={`text-meta transition-colors duration-200 ${state.checksPassed ? "text-success" : "text-fg-faint"}`}
    />
    <span
      className={`text-meta tabular-nums transition-colors duration-200 ${state.checksPassed ? "text-success" : "text-fg-muted"}`}
    >
      <Roll>{state.checksPassed ? "3 of 3" : "2 of 3"}</Roll>
      {compact ? null : " checks"}
    </span>
  </span>
);

const ThreadHeader = ({
  state,
  layout,
}: {
  readonly state: DemoState;
  readonly layout: Layout;
}) => (
  <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line pr-2 pl-2.5">
    <span className="relative flex h-7 min-w-0 items-center gap-2 rounded-row bg-selected px-2.5 shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <ProjectIdenticon name={PROJECT} size="sm" className="size-[1.125rem]" />
      <span className="truncate text-label font-medium text-fg">{NEW_THREAD_TITLE}</span>
    </span>
    {layout === "compact" ? <GhostIcon icon={Check} target="settle-thread" small /> : null}
    <span className="flex-1" />
    <ChangesPill state={state} compact={layout === "compact"} />
    {layout === "wide" ? (
      <>
        <span
          className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-chip bg-danger/14 px-[0.4375rem] text-label text-danger transition-opacity duration-200 ${
            state.working ? "opacity-100" : "opacity-0"
          }`}
        >
          <Icon icon={Stop} className="size-3.5" />
          Stop
        </span>
        <GhostIcon icon={PanelRightSolid} />
      </>
    ) : null}
  </header>
);

const Turn = ({ state }: { readonly state: DemoState }) => (
  <article className="space-y-4">
    <div className="flex justify-end">
      <div className="demo-bubble max-w-[78%] min-w-0 rounded-canvas bg-raised px-3.5 py-2 text-[0.90625rem] leading-[1.5] text-fg">
        {PROMPT}
      </div>
    </div>
    <div className="space-y-2">
      <WorkProgress working={state.working} tools={state.tools} />
      <Collapse open={state.diff}>
        <div className="pt-1 pb-1">
          <DiffCard />
        </div>
      </Collapse>
      <div className="text-[0.90625rem] leading-[1.6] text-fg">
        <Stream text={ANSWER} count={state.answer} />
      </div>
      <Collapse open={state.checkpoint}>
        <div className="flex items-center gap-2 pt-1">
          <span className="inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-meta text-fg-muted shadow-[inset_0_0_0_1px_var(--color-edge)]">
            <Icon icon={Rewind} className="size-3" />
            Checkpoint 2 · 3 files
          </span>
          <span className="text-meta text-fg-faint">Rewind to here</span>
        </div>
      </Collapse>
    </div>
  </article>
);

export const ThreadView = ({
  state,
  layout,
}: {
  readonly state: DemoState;
  readonly layout: Layout;
}) => (
  <div className="flex h-full min-h-0 flex-col">
    <ThreadHeader state={state} layout={layout} />
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="demo-thread-scroll flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-4 pt-6 pb-6">
          <div className="mx-auto w-full max-w-composer">
            <Turn state={state} />
          </div>
        </div>
        <div className="shrink-0 px-4 pb-4">
          <div className="mx-auto w-full max-w-composer">
            <Composer draft="" compact />
          </div>
        </div>
      </div>
      <div className="demo-pane" data-open={state.pane || undefined} data-layout={layout}>
        <div className="demo-pane-inner">
          <SidePane passed={state.checksPassed} />
        </div>
      </div>
    </div>
  </div>
);
