import { EditOne, Search } from "@mynaui/icons-react";
import { ScuttleLogo } from "@web/components/ui/ScuttleLogo.tsx";

import { AppSidebar } from "@/components/demo/AppSidebar";
import { HomeView } from "@/components/demo/HomeView";
import { GhostIcon } from "@/components/demo/parts";
import { ThreadView } from "@/components/demo/ThreadView";
import type { HorizonRendererPreference } from "@/components/dither/DitherHorizon";
import type { DemoState } from "@/lib/demo/story";
import type { Layout } from "@/lib/stageshow/fit";
import type { ThemeDefinition } from "@/lib/themes";

interface ScuttleWindowProps {
  readonly state: DemoState;
  readonly layout: Layout;
  readonly theme: ThemeDefinition;
  readonly renderer: HorizonRendererPreference;
}

const CompactBar = () => (
  <div className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-2.5">
    <ScuttleLogo className="text-fg" />
    <span className="flex-1" />
    <GhostIcon icon={Search} />
    <GhostIcon icon={EditOne} target="new-thread" />
  </div>
);

export const ScuttleWindow = ({ state, layout, theme, renderer }: ScuttleWindowProps) => (
  <div className="demo-window" data-layout={layout}>
    {layout === "wide" ? <AppSidebar state={state} /> : <CompactBar />}
    <main
      className="flex min-h-0 min-w-0 flex-1 flex-col p-2 pt-2 data-[layout=wide]:pl-0"
      data-layout={layout}
    >
      <div
        data-target="canvas"
        className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden rounded-canvas border border-canvas-edge bg-canvas shadow-(--shadow-canvas)"
      >
        <div
          className="demo-view"
          data-active={state.view === "home" || undefined}
          data-offstage={state.view !== "home" || undefined}
        >
          <HomeView draft={state.draft} layout={layout} theme={theme} renderer={renderer} />
        </div>
        <div
          className="demo-view"
          data-active={state.view === "thread" || undefined}
          data-offstage={state.view !== "thread" || undefined}
        >
          <ThreadView state={state} layout={layout} />
        </div>
      </div>
    </main>
  </div>
);
