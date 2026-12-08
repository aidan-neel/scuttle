export interface LinkStatusBarHost {
  readonly openExternal: (url: string) => void;
  readonly navigate: (href: string) => void;
}

/**
 * Electrobun leaves WebView2's status bar on, and it previews the `href` of any hovered or focused
 * anchor. The preload serializes this with `toString`, so it must not close over module scope.
 */
export const hideLinkStatusBar = (
  page: Window & typeof globalThis,
  host: LinkStatusBarHost,
): void => {
  const doc = page.document;
  const stored = "data-scuttle-href";
  const hiddenLink = `a[${stored}]`;

  const hide = (anchor: Element) => {
    const href = anchor.getAttribute("href");
    if (href === null || anchor.hasAttribute("download")) return;

    anchor.setAttribute(stored, href);
    anchor.removeAttribute("href");
    if (!anchor.hasAttribute("tabindex")) anchor.setAttribute("tabindex", "0");
    if (!anchor.hasAttribute("role")) anchor.setAttribute("role", "link");
  };

  const hideWithin = (node: Node) => {
    if (!(node instanceof page.Element)) return;

    if (node.localName === "a") hide(node);
    for (const anchor of node.querySelectorAll("a[href]")) hide(anchor);
  };

  const observer = new page.MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "childList") {
        for (const node of record.addedNodes) hideWithin(node);
        continue;
      }

      const { target } = record;
      if (target instanceof page.Element && target.localName === "a") hide(target);
    }
  });
  observer.observe(doc, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["href"],
  });
  for (const anchor of doc.querySelectorAll("a[href]")) hide(anchor);

  // The cursor sits in Tailwind's base layer so that `cursor-*` utilities still win, as they do
  // over the browser's own link cursor.
  const addCursorStyle = () => {
    const style = doc.createElement("style");
    style.textContent = `@layer theme, base, components, utilities;
@layer base { ${hiddenLink}:not([aria-disabled="true"]) { cursor: pointer; } }`;
    (doc.head ?? doc.documentElement).append(style);
  };
  if (doc.documentElement) addCursorStyle();
  else doc.addEventListener("DOMContentLoaded", addCursorStyle, { once: true });

  // Bubbling on `window` runs after React's handlers, so a router link has already claimed its
  // click. A disabled link keeps a stale stored href because React has no `href` left to remove.
  const follow = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button > 1) return;

    const target = event.target instanceof page.Element ? event.target : null;
    const anchor = target?.closest(hiddenLink);
    if (!anchor || anchor.getAttribute("aria-disabled") === "true") return;

    const url = URL.parse(anchor.getAttribute(stored) ?? "", doc.baseURI);
    if (url === null) return;

    const inApp = url.protocol === page.location.protocol && url.host === page.location.host;
    if (!inApp && !["http:", "https:", "mailto:"].includes(url.protocol)) return;

    event.preventDefault();
    if (!inApp) {
      host.openExternal(url.href);
      return;
    }

    const newWindow = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey;
    if (!newWindow) {
      page.location.assign(url.href);
      return;
    }

    const isHashRoute = url.protocol === "views:" && url.hash.startsWith("#/");
    host.navigate(isHashRoute ? url.hash.slice(1) : `${url.pathname}${url.search}${url.hash}`);
  };
  page.addEventListener("click", follow);
  page.addEventListener("auxclick", follow);

  page.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.isComposing) return;

    const { target, ctrlKey, metaKey, shiftKey, altKey } = event;
    if (!(target instanceof page.Element) || !target.matches(hiddenLink)) return;

    event.preventDefault();
    const modifiers = { ctrlKey, metaKey, shiftKey, altKey };
    target.dispatchEvent(
      new page.MouseEvent("click", { bubbles: true, cancelable: true, ...modifiers }),
    );
  });
};
