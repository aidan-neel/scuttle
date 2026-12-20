import { describe, expect, test } from "bun:test";

const homeRoute = await Bun.file(new URL("../../../src/routes/index.tsx", import.meta.url)).text();
const shellLayout = await Bun.file(
  new URL("../../../src/components/shell/ShellLayout.tsx", import.meta.url),
).text();

const classesAfter = (source: string, marker: string) => {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`Missing ${marker}`);

  const className = source.slice(start).match(/className="([^"]+)"/)?.[1];
  if (className === undefined) throw new Error(`No className after ${marker}`);

  return { start, classes: className.split(/\s+/) };
};

describe("home backdrop", () => {
  test("shares the canvas focus group with the home form and stays outside its scroller", () => {
    const frame = classesAfter(shellLayout, "data-workspace-canvas");
    const section = classesAfter(homeRoute, "<section");
    expect(frame.classes).toEqual(
      expect.arrayContaining(["group/home", "relative", "flex-1", "isolate"]),
    );
    expect(section.classes).toContain("overflow-y-auto");
    expect(homeRoute).not.toContain("LazyHomeBackdrop");
  });

  test("renders in the canvas after the tab bar, so the frame starts below it", () => {
    const tabBar = shellLayout.indexOf("<WorkspaceTabBar");
    const routeContent = shellLayout.indexOf("{children}");

    expect(tabBar).toBeGreaterThan(-1);
    expect(tabBar).toBeLessThan(routeContent);
  });
});
