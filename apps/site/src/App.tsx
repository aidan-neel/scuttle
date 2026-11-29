import { useState } from "react";

import { HeroDemo } from "@/components/demo/HeroDemo";
import type { HorizonRendererPreference } from "@/components/dither/DitherHorizon";
import { Hero } from "@/components/page/Hero";
import { TopBar } from "@/components/page/TopBar";
import type { Platform } from "@/lib/download";
import { MotionProvider } from "@/lib/motion/MotionProvider";
import { applyTheme, DEFAULT_THEME_ID, getTheme } from "@/lib/themes";
import type { ThemeId } from "@/lib/themes";

interface AppProps {
  readonly renderer: HorizonRendererPreference;
  readonly platform: Platform;
}

export const App = ({ renderer, platform }: AppProps) => {
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME_ID);

  const selectTheme = (id: ThemeId) => {
    applyTheme(document.documentElement, id);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", getTheme(id).themeColor);
    setTheme(id);
  };

  return (
    <MotionProvider>
      <div className="site-page">
        <TopBar theme={theme} onSelectTheme={selectTheme} />
        <main className="site-main">
          <Hero platform={platform} />
          <div className="site-stage">
            <HeroDemo theme={getTheme(theme)} renderer={renderer} />
          </div>
        </main>
      </div>
    </MotionProvider>
  );
};
