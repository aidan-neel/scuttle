import { ScuttleWindow } from "@/components/demo/ScuttleWindow";
import type { HorizonRendererPreference } from "@/components/dither/DitherHorizon";
import { DEMO_STORY, REST } from "@/lib/demo/story";
import { Stage } from "@/lib/stageshow/Stage";
import type { ThemeDefinition } from "@/lib/themes";

const SIZES = {
  compact: { height: 520, width: 358 },
  wide: { height: 560, width: 1120 },
} as const;

const RESTS = { compact: REST, wide: REST } as const;

interface HeroDemoProps {
  readonly theme: ThemeDefinition;
  readonly renderer: HorizonRendererPreference;
}

export const HeroDemo = ({ theme, renderer }: HeroDemoProps) => (
  <Stage
    story={DEMO_STORY}
    sizes={SIZES}
    compactBelow={640}
    rest={RESTS}
    label="Scuttle running a coding agent: a prompt is sent, the agent edits the sync routes, and the pull request checks pass."
    className="site-demo"
  >
    {(state, layout) => (
      <ScuttleWindow state={state} layout={layout} theme={theme} renderer={renderer} />
    )}
  </Stage>
);
