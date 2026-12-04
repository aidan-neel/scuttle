export interface LinkClickSpy {
  readonly bridgeOpened: string[];
  readonly restore: () => void;
}

export const spyOnLinkClicks = (desktop: boolean): LinkClickSpy => {
  const bridgeOpened: string[] = [];
  if (desktop) {
    Reflect.set(window, "scuttleDesktop", {
      openExternal: async (url: string) => {
        bridgeOpened.push(url);
      },
    });
  }

  return {
    bridgeOpened,
    restore: () => Reflect.deleteProperty(window, "scuttleDesktop"),
  };
};

/**
 * Reports whether the page's handlers left the click to the browser, then cancels it so
 * happy-dom does not navigate or fetch the link.
 */
export const clickLink = (
  link: Element,
  init: MouseEventInit = {},
): { readonly native: boolean } => {
  let native = false;
  const record = (event: Event) => {
    native = !event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener("click", record);
  link.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }),
  );
  document.removeEventListener("click", record);

  return { native };
};

export const linkByText = (container: ParentNode, text: string): HTMLAnchorElement => {
  const link = [...container.querySelectorAll("a")].find((a) => a.textContent === text);
  if (link === undefined) throw new Error(`No link with text "${text}" was rendered`);

  return link;
};
