import { describe, expect, test } from "bun:test";
import { Menu } from "@base-ui/react/menu";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuGroup,
  MenuRadioItem,
  MenuSeparator,
} from "../../../src/components/ui/Menu.tsx";

describe("MenuGroup", () => {
  test("wraps Menu.GroupLabel inside Menu.Group so Base UI MenuGroupContext is always provided", () => {
    const html = renderToStaticMarkup(
      <Menu.Root open>
        <MenuGroup label="Agent">
          <Menu.Item className={MENU_ITEM_CLASS}>All agents</Menu.Item>
        </MenuGroup>
      </Menu.Root>,
    );

    expect(html).toContain("Agent");
    expect(html).toContain("All agents");
    expect(html).toContain('role="group"');
  });
});

describe("menu styling", () => {
  test("keeps interactive items crisp while deeply muting group labels", () => {
    expect(MENU_ITEM_CLASS).toContain("text-fg ");
    expect(MENU_ITEM_CLASS).not.toContain("text-fg-secondary");
    expect(MENU_ITEM_DANGER_CLASS).toContain("text-danger");

    const html = renderToStaticMarkup(
      <Menu.Root open>
        <MenuGroup label="Show">
          <Menu.Item className={MENU_ITEM_CLASS}>Active</Menu.Item>
        </MenuGroup>
      </Menu.Root>,
    );

    expect(html).toContain("text-meta font-medium text-fg-faint");
  });

  test("marks checked items with a check alone, filling a row only while highlighted", () => {
    expect(MENU_ITEM_CLASS).toContain("data-highlighted:bg-(--wash)");
    expect(MENU_ITEM_CLASS).not.toMatch(/data-checked:\S*bg-/);

    const html = renderToStaticMarkup(
      <Menu.Root open>
        <Menu.RadioGroup value="active">
          <MenuRadioItem value="active">Active</MenuRadioItem>
        </Menu.RadioGroup>
        <MenuSeparator />
      </Menu.Root>,
    );

    expect(html).not.toMatch(/data-checked:\S*bg-/);
    expect(html).toContain("bg-line");
    expect(html).not.toContain("bg-edge");
  });
});
