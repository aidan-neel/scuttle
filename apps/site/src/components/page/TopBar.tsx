import type { CSSProperties } from "react";

import { ScuttleLogo } from "@web/components/ui/ScuttleLogo.tsx";

import { PauseToggle } from "@/components/shell/PauseToggle";
import { GitHubMark } from "@/components/shell/GitHubMark";
import { REPO_URL } from "@/lib/download";
import { THEMES } from "@/lib/themes";
import type { ThemeId } from "@/lib/themes";

const dotStyle = (canvas: string, primary: string): CSSProperties & Record<"--dot", string> => ({
  "--dot": canvas,
  color: primary,
});

interface TopBarProps {
  readonly theme: ThemeId;
  readonly onSelectTheme: (id: ThemeId) => void;
}

export const TopBar = ({ theme, onSelectTheme }: TopBarProps) => (
  <header className="site-topbar">
    <a href="/" aria-label="Scuttle home" className="site-logo focus-ring">
      <ScuttleLogo className="text-fg" />
    </a>
    <div className="site-topbar-actions">
      <div role="radiogroup" aria-label="Theme" className="theme-dots">
        {THEMES.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={option.id === theme}
            aria-label={option.name}
            title={option.name}
            onClick={() => onSelectTheme(option.id)}
            className="theme-dot focus-ring"
            style={dotStyle(option.swatch.canvas, option.swatch.primary)}
          />
        ))}
      </div>
      <PauseToggle />
      <a href={REPO_URL} aria-label="Scuttle on GitHub" className="site-icon-link focus-ring">
        <GitHubMark className="size-4" />
      </a>
    </div>
  </header>
);
