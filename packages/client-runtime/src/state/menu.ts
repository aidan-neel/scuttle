/**
 * A menu or popover. Opening never waits on data: `press` opens in the same transition, and the
 * data the menu shows lives in its own `Resource`, which no menu event reads.
 */
export type Menu = { readonly kind: "closed" } | { readonly kind: "open" };

export type MenuEvent =
  | { readonly kind: "press" }
  | { readonly kind: "openChange"; readonly open: boolean }
  | { readonly kind: "select" }
  | { readonly kind: "dismiss" };

export const closedMenu: Menu = { kind: "closed" };
const openMenu: Menu = { kind: "open" };

export const reduceMenu = (state: Menu, event: MenuEvent): Menu => {
  switch (event.kind) {
    case "press":
      return state.kind === "open" ? closedMenu : openMenu;
    case "openChange":
      return event.open ? openMenu : closedMenu;
    case "select":
    case "dismiss":
      return closedMenu;
  }
};
