import { describe, expect, test } from "bun:test";
import { Menu } from "@base-ui/react/menu";
import { renderToStaticMarkup } from "react-dom/server";
import { MENU_ITEM_CLASS, MenuGroup } from "../../../src/components/ui/Menu.tsx";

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
