import { describe, expect, test } from "bun:test";
import { sidebarRowSurface, threadRowSurface } from "../../../src/components/shell/sidebarRow.ts";
import { tabClass } from "../../../src/components/shell/WorkspaceTabParts.tsx";

const RAISED = ["shadow-", "linear-gradient", "fill-raised", "inset-ring", "bg-selected"];

describe("flat navigation surfaces", () => {
  test("selected bot and thread rows use a flat fill with no raised shadow, gradient or ring", () => {
    for (const surface of [sidebarRowSurface(true), threadRowSurface(true)]) {
      expect(surface).toBe("bg-fg/6");
      for (const token of RAISED) expect(surface).not.toContain(token);
    }
  });

  test("idle thread rows keep hover, focus and popup fills without a ring", () => {
    const idle = threadRowSurface(false);
    expect(idle).toContain("hover:bg-fg/4");
    expect(idle).toContain("has-[:focus-visible]:bg-fg/4");
    expect(idle).toContain("has-[[data-popup-open]]:bg-fg/4");
    expect(idle).not.toContain("inset-ring");
    expect(idle).not.toContain("shadow-");
  });

  test("active tab uses a flat fill with no tab shadow", () => {
    const active = tabClass(true, "Pip");
    expect(active).toContain("bg-fg/7");
    expect(active).not.toContain("shadow-");
    expect(active).not.toContain("bg-selected");
    expect(active).not.toContain("linear-gradient");
  });
});
