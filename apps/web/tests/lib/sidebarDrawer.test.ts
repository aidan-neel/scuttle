import { describe, expect, test } from "bun:test";
import { toggleSidebarVisibility } from "../../src/lib/sidebarDrawer.ts";

describe("sidebar toggle by viewport", () => {
  test("at desktop width the toggle flips the rail and never opens the drawer", () => {
    expect(toggleSidebarVisibility({ railOpen: true, drawerOpen: false }, false)).toEqual({
      railOpen: false,
      drawerOpen: false,
    });
    expect(toggleSidebarVisibility({ railOpen: false, drawerOpen: false }, false)).toEqual({
      railOpen: true,
      drawerOpen: false,
    });
  });

  test("below md the toggle flips the drawer and leaves the desktop rail as it was", () => {
    expect(toggleSidebarVisibility({ railOpen: true, drawerOpen: false }, true)).toEqual({
      railOpen: true,
      drawerOpen: true,
    });
    expect(toggleSidebarVisibility({ railOpen: false, drawerOpen: true }, true)).toEqual({
      railOpen: false,
      drawerOpen: false,
    });
  });
});
