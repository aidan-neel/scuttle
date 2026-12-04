import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DESKS,
  type Desk,
  DeskSwitch,
  deskAfterKey,
  deskPanelId,
  deskTabId,
  ReviewDeskPanel,
} from "../../../src/components/shell/DeskSwitch.tsx";

const tabMarkup = (markup: string, desk: Desk) => {
  const tab = markup.match(new RegExp(`<button[^>]*data-desk="${desk}"[^>]*>`));
  if (tab === null) throw new Error(`No tab rendered for the ${desk} desk`);
  return tab[0];
};

describe("deskAfterKey", () => {
  test("moves to the next desk on ArrowRight and wraps from the last desk", () => {
    expect(deskAfterKey("build", "ArrowRight")).toBe("review");
    expect(deskAfterKey("review", "ArrowRight")).toBe("build");
  });

  test("moves to the previous desk on ArrowLeft and wraps from the first desk", () => {
    expect(deskAfterKey("review", "ArrowLeft")).toBe("build");
    expect(deskAfterKey("build", "ArrowLeft")).toBe("review");
  });

  test("jumps to the first desk on Home and the last desk on End", () => {
    expect(deskAfterKey("review", "Home")).toBe("build");
    expect(deskAfterKey("build", "End")).toBe("review");
  });

  test("ignores keys that do not move between tabs", () => {
    for (const key of ["Enter", " ", "Tab", "ArrowDown", "a"]) {
      expect(deskAfterKey("build", key)).toBeNull();
    }
  });
});

describe("DeskSwitch", () => {
  test("renders one tab per desk inside a labelled tablist", () => {
    const markup = renderToStaticMarkup(<DeskSwitch value="build" onChange={() => {}} />);
    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('aria-label="Desk"');
    expect(markup.match(/role="tab"/g)).toHaveLength(DESKS.length);
  });

  test("marks only the current desk as selected and keeps it as the single tab stop", () => {
    const markup = renderToStaticMarkup(<DeskSwitch value="review" onChange={() => {}} />);
    const review = tabMarkup(markup, "review");
    const build = tabMarkup(markup, "build");
    expect(review).toContain('aria-selected="true"');
    expect(review).toContain('tabindex="0"');
    expect(build).toContain('aria-selected="false"');
    expect(build).toContain('tabindex="-1"');
  });

  test("points each tab at the panel it controls", () => {
    const markup = renderToStaticMarkup(<DeskSwitch value="build" onChange={() => {}} />);
    for (const desk of DESKS) {
      const tab = tabMarkup(markup, desk.id);
      expect(tab).toContain(`id="${deskTabId(desk.id)}"`);
      expect(tab).toContain(`aria-controls="${deskPanelId(desk.id)}"`);
    }
  });
});

describe("ReviewDeskPanel", () => {
  test("is the panel the Review tab controls and says the desk is coming soon", () => {
    const markup = renderToStaticMarkup(<ReviewDeskPanel />);
    expect(markup).toContain('role="tabpanel"');
    expect(markup).toContain(`id="${deskPanelId("review")}"`);
    expect(markup).toContain(`aria-labelledby="${deskTabId("review")}"`);
    expect(markup).toContain("Coming soon");
  });

  test("shows a decorative dithered horizon above the coming-soon copy", () => {
    const markup = renderToStaticMarkup(<ReviewDeskPanel />);
    const accent = markup.indexOf("data-dither-accent");

    expect(accent).toBeGreaterThan(-1);
    expect(accent).toBeLessThan(markup.indexOf("Coming soon"));
    expect(markup.match(/<div[^>]*data-dither-accent[^>]*>/)?.[0]).toContain('aria-hidden="true"');
  });
});
