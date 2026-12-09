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

describe("home glyph backdrop", () => {
  test("is anchored to a positioned home frame and reaches up behind the tab bar", () => {
    const frame = classesAfter(homeRoute, "return (\n    <div");
    const backdrop = classesAfter(homeRoute, "<motion.div");

    expect(frame.classes).toEqual(expect.arrayContaining(["group/home", "relative", "flex-1"]));
    expect(frame.start).toBeLessThan(backdrop.start);
    expect(backdrop.classes).toEqual(
      expect.arrayContaining([
        "absolute",
        "inset-x-0",
        "bottom-0",
        "-top-[var(--workspace-tab-bar-height,0px)]",
        "-z-10",
      ]),
    );
  });

  test("sits beside the scrolling section, not inside it", () => {
    const backdrop = classesAfter(homeRoute, "<motion.div");
    const section = classesAfter(homeRoute, "<section");

    expect(backdrop.start).toBeLessThan(section.start);
    expect(section.classes).toContain("overflow-y-auto");
    expect(section.classes.filter((name) => /^(relative|absolute|group\/)/.test(name))).toEqual([]);
  });

  test("renders in the canvas after the tab bar, so the frame starts below it", () => {
    const tabBar = shellLayout.indexOf("<WorkspaceTabBar");
    const routeContent = shellLayout.indexOf("{children}");

    expect(tabBar).toBeGreaterThan(-1);
    expect(tabBar).toBeLessThan(routeContent);
  });
});
