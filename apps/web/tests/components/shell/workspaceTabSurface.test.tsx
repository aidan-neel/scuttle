import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceTabStrip } from "../../../src/components/shell/WorkspaceTabStrip.tsx";
import { tabBarSurface } from "../../../src/lib/workspaceTabs.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const headerClasses = (surface?: "clear" | "solid") => {
  const markup = renderToStaticMarkup(
    <WorkspaceTabStrip
      listRef={null}
      slotRef={null}
      onNewThread={() => undefined}
      {...(surface === undefined ? {} : { surface })}
    >
      <span />
    </WorkspaceTabStrip>,
  );
  const header = markup.match(/<header[^>]*>/)?.[0] ?? "";

  return {
    classes: header.match(/class="([^"]*)"/)?.[1]?.split(" ") ?? [],
    surface: header.match(/data-surface="([^"]*)"/)?.[1],
  };
};

describe("workspace tab bar surface", () => {
  test("is clear on Home and solid on every other tab route", () => {
    expect(tabBarSurface("/")).toBe("clear");
    for (const path of ["/threads/t1", "/bots/a1", "/issues", "/pulls", "/settings/general"]) {
      expect(tabBarSurface(path)).toBe("solid");
    }
  });

  test("a clear strip has no fill, border, or shadow so the Home backdrop shows through", () => {
    const { classes, surface } = headerClasses("clear");

    expect(surface).toBe("clear");
    expect(classes.filter((name) => /^(bg-|border|shadow)/.test(name))).toEqual([]);
  });

  test("a solid strip paints the canvas colour, and solid is the default", () => {
    for (const option of ["solid", undefined] as const) {
      const { classes, surface } = headerClasses(option);

      expect(surface).toBe("solid");
      expect(classes).toContain("bg-canvas");
    }
  });

  test("the Home backdrop covers the entire canvas behind the tab bar", () => {
    const shell = read("../../../src/components/shell/ShellLayout.tsx");
    const layer = read("../../../src/components/home/NewThreadTransition.tsx");

    expect(shell).toMatch(
      /data-workspace-canvas[\s\S]*<WorkspaceTabBar[\s\S]*<NewThreadTransition/,
    );
    expect(layer).toContain("absolute inset-0 -z-10");
    expect(read("../../../src/components/shell/WorkspaceTabStrip.tsx")).toContain("h-11");
  });
});
