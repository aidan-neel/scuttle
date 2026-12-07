import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as focusModule from "../../src/lib/sidebarToggleFocus.ts";

// Lexical fixes CAN_USE_DOM when it first loads, so it must load before a DOM exists, as the
// composer harness expects; a module loaded under this file's DOM would break composer tests.
beforeAll(() => {
  GlobalRegistrator.register();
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

const rail = () => {
  const element = region(false);
  element.dataset.sidebarRail = "";

  return element;
};

describe("Sidebar toggle focus: before the toggle", () => {
  test("hands off when collapsing with focus inside the rail", () => {
    const collapse = toggle("collapse", "Collapse sidebar", rail());
    collapse.focus();

    expect(focusModule.focusGoesInert("expand")).toBe(true);
  });

  test("hands off when expanding with focus on Expand sidebar", () => {
    const expand = toggle("expand", "Expand sidebar", region(false));
    expand.focus();

    expect(focusModule.focusGoesInert("collapse")).toBe(true);
  });

  test("leaves focus on <body> when nothing was focused, as after the shortcut or a WebKit click", () => {
    toggle("collapse", "Collapse sidebar", rail());
    toggle("expand", "Expand sidebar", region(false));

    expect(focusModule.focusGoesInert("expand")).toBe(false);
    expect(focusModule.focusGoesInert("collapse")).toBe(false);
  });

  test("leaves focus on a live control such as the composer", () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();

    expect(focusModule.focusGoesInert("expand")).toBe(false);
  });
});

describe("Sidebar toggle focus: after the toggle", () => {
  test("moves focus from an inert Collapse sidebar to the shown Expand sidebar", () => {
    const sidebar = rail();
    const collapse = toggle("collapse", "Collapse sidebar", sidebar);
    const hiddenExpand = toggle("expand", "Expand sidebar (tab strip)", region(true));
    const expand = toggle("expand", "Expand sidebar", region(false));
    collapse.focus();
    sidebar.toggleAttribute("inert", true);

    focusModule.focusShownSidebarToggle("expand");

    expect(document.activeElement === expand).toBe(true);
    expect(document.activeElement === hiddenExpand).toBe(false);
  });

  test("moves focus from <body> to Collapse sidebar after Expand sidebar goes inert", () => {
    const collapse = toggle("collapse", "Collapse sidebar", rail());
    const expandRegion = region(false);
    const expand = toggle("expand", "Expand sidebar", expandRegion);
    expand.focus();
    expandRegion.toggleAttribute("inert", true);
    expand.blur();

    focusModule.focusShownSidebarToggle("collapse");

    expect(document.activeElement === collapse).toBe(true);
  });

  test("keeps focus that already moved to another live control", () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    toggle("expand", "Expand sidebar", region(false));
    composer.focus();

    focusModule.focusShownSidebarToggle("expand");

    expect(document.activeElement === composer).toBe(true);
  });
});
