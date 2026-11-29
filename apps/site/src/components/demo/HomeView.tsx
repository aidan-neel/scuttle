import { AsciiCrest } from "@/components/ascii/AsciiCrest";
import { Composer, ComposerContextBar } from "@/components/demo/Composer";
import { DitherHorizon } from "@/components/dither/DitherHorizon";
import type { HorizonRendererPreference } from "@/components/dither/DitherHorizon";
import type { Layout } from "@/lib/stageshow/fit";
import type { ThemeDefinition } from "@/lib/themes";

interface HomeViewProps {
  readonly draft: string;
  readonly layout: Layout;
  readonly theme: ThemeDefinition;
  readonly renderer: HorizonRendererPreference;
}

export const HomeView = ({ draft, layout, theme, renderer }: HomeViewProps) => (
  <div className="relative h-full">
    <DitherHorizon palette={theme.horizon} renderer={renderer} className="absolute inset-0" />
    <AsciiCrest theme={theme.id} />
    <div
      className={`absolute inset-x-0 flex justify-center ${
        layout === "compact" ? "top-[30%] px-3" : "top-[36%] px-10"
      }`}
    >
      <div className="w-full max-w-composer">
        <Composer draft={draft} compact={layout === "compact"} targets />
        {layout === "wide" ? <ComposerContextBar /> : null}
      </div>
    </div>
  </div>
);
