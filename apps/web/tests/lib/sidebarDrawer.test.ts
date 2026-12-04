import { describe, expect, test } from "bun:test";
import { toggleSidebarVisibility } from "../../src/lib/sidebarDrawer.ts";

describe("sidebar toggle by viewport", () => {
  test("at desktop width the toggle flips the rail and never opens the drawer", () => {
    expect(
      toggleSidebarVisibility(
        { railOpen: true, drawerOpen: false },
        { isNarrow: false, otherDialogOpen: false },
      ),
    ).toEqual({
      railOpen: false,
      drawerOpen: false,
    });
    expect(
      toggleSidebarVisibility(
        { railOpen: false, drawerOpen: false },
        { isNarrow: false, otherDialogOpen: false },
      ),
    ).toEqual({
      railOpen: true,
      drawerOpen: false,
    });
  });

  test("below md the toggle flips the drawer and leaves the desktop rail as it was", () => {
    expect(
      toggleSidebarVisibility(
        { railOpen: true, drawerOpen: false },
        { isNarrow: true, otherDialogOpen: false },
      ),
    ).toEqual({
      railOpen: true,
      drawerOpen: true,
    });
    expect(
      toggleSidebarVisibility(
        { railOpen: false, drawerOpen: true },
        { isNarrow: true, otherDialogOpen: false },
      ),
    ).toEqual({
      railOpen: false,
      drawerOpen: false,
    });
  });

  test("below md the toggle leaves the drawer alone while another dialog is open", () => {
    const visibility = { railOpen: true, drawerOpen: true };
    expect(toggleSidebarVisibility(visibility, { isNarrow: true, otherDialogOpen: true })).toEqual(
      visibility,
    );
  });

  test("at desktop width another open dialog does not stop the rail toggle", () => {
    expect(
      toggleSidebarVisibility(
        { railOpen: true, drawerOpen: false },
        { isNarrow: false, otherDialogOpen: true },
      ),
    ).toEqual({ railOpen: false, drawerOpen: false });
  });
});
