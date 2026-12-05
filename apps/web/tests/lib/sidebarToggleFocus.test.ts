import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";

let focusModule: typeof import("../../src/lib/sidebarToggleFocus.ts");

beforeAll(async () => {
  GlobalRegistrator.register();
  focusModule = await import("../../src/lib/sidebarToggleFocus.ts");
});

afterEach(() => {
  document.body.innerHTML = "";
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const toggle = (kind: "collapse" | "expand", label: string, parent: HTMLElement) => {
  const button = document.createElement("button");
  button.dataset.sidebarToggle = kind;
  button.setAttribute("aria-label", label);
  parent.append(button);

  return button;
};

const region = (inert: boolean) => {
  const element = document.createElement("div");
  element.toggleAttribute("inert", inert);
  document.body.append(element);

  return element;
};

describe("Sidebar toggle focus handoff", () => {
  test("moves focus from an inert Collapse sidebar to the shown Expand sidebar", () => {
    const rail = region(false);
    const collapse = toggle("collapse", "Collapse sidebar", rail);
    const hiddenExpand = toggle("expand", "Expand sidebar (tab strip)", region(true));
    const expand = toggle("expand", "Expand sidebar", region(false));
    collapse.focus();
    rail.toggleAttribute("inert", true);

    focusModule.handOffSidebarToggleFocus("expand");

    expect(document.activeElement).toBe(expand);
    expect(document.activeElement).not.toBe(hiddenExpand);
  });

  test("moves focus from <body> to Collapse sidebar after Expand sidebar goes inert", () => {
    const collapse = toggle("collapse", "Collapse sidebar", region(false));
    const expandRegion = region(false);
    const expand = toggle("expand", "Expand sidebar", expandRegion);
    expand.focus();
    expandRegion.toggleAttribute("inert", true);
    expand.blur();

    focusModule.handOffSidebarToggleFocus("collapse");

    expect(document.activeElement).toBe(collapse);
  });

  test("leaves focus alone when it sits on a live control such as the composer", () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    toggle("expand", "Expand sidebar", region(false));
    composer.focus();

    focusModule.handOffSidebarToggleFocus("expand");

    expect(document.activeElement).toBe(composer);
  });
});
