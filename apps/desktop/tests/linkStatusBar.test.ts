import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { DesktopBridge } from "@scuttle/contracts";
import { Window } from "happy-dom";
import { buildDesktopBridgePreload } from "../src/bun/bridgePreload.ts";

const APP_URL = "http://127.0.0.1:4312/";

let open: Window | null = null;

afterEach(async () => {
  await open?.happyDOM.close();
  open = null;
});

const load = async (markup: string, platform: "darwin" | "win32" = "win32") => {
  const win = new Window({ url: APP_URL });
  open = win;
  win.document.body.innerHTML = markup;

  const sent: unknown[] = [];
  Reflect.set(win, "__electrobunSendToHost", (message: unknown) => sent.push(message));
  const assign = spyOn(win.location, "assign").mockImplementation(() => {});
  const script = buildDesktopBridgePreload({ platform, appVersion: "0.1.0", serverUrl: APP_URL });
  new Function("window", script)(win);
  await win.happyDOM.waitUntilComplete();

  const link = () => {
    const anchor = win.document.querySelector("a");
    if (anchor === null) throw new Error("Expected an anchor in the page");
    return anchor;
  };

  const click = (init: { ctrlKey?: boolean; button?: number; type?: string } = {}) => {
    const { type = "click", ...rest } = init;
    const event = new win.MouseEvent(type, { bubbles: true, cancelable: true, ...rest });
    link().dispatchEvent(event);
    return event;
  };

  const pressEnter = () =>
    link().dispatchEvent(
      new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );

  return { win, sent, assign, link, click, pressEnter };
};

describe("desktop link status bar", () => {
  it("moves an internal href out of reach and keeps the link focusable with a pointer", async () => {
    const { win, link } = await load('<a href="/pulls">Pull requests</a>');

    expect(link().getAttribute("href")).toBeNull();
    expect(link().getAttribute("data-scuttle-href")).toBe("/pulls");
    expect(link().tabIndex).toBe(0);
    expect(link().getAttribute("role")).toBe("link");
    expect(win.document.head.querySelector("style")?.textContent).toContain(
      'a[data-scuttle-href]:not([aria-disabled="true"]) { cursor: pointer; }',
    );
  });

  it("keeps a tabindex and role the page already set", async () => {
    const { link } = await load('<a href="/pulls" tabindex="-1" role="menuitem">Pulls</a>');

    expect(link().getAttribute("tabindex")).toBe("-1");
    expect(link().getAttribute("role")).toBe("menuitem");
  });

  it("leaves a click that a router handler already claimed alone", async () => {
    const { sent, assign, link, click } = await load('<a href="/pulls">Pulls</a>');
    link().addEventListener("click", (event) => event.preventDefault());

    click();

    expect(assign).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("loads a plain internal link in place on an unhandled click", async () => {
    const { sent, assign, click } = await load('<a href="/pulls?state=open">Pulls</a>');

    click();

    expect(assign.mock.calls).toEqual([[`${APP_URL}pulls?state=open`]]);
    expect(sent).toEqual([]);
  });

  it("routes a Ctrl-click or middle click inside the app without reloading", async () => {
    const { win, assign, click } = await load('<a href="/issues?issue=A-1">A-1</a>');
    const hrefs: string[] = [];
    const bridge: DesktopBridge = Reflect.get(win, "scuttleDesktop");
    bridge.onNavigate?.((href) => hrefs.push(href));

    click({ ctrlKey: true });
    click({ type: "auxclick", button: 1 });
    click({ type: "auxclick", button: 2 });

    expect(hrefs).toEqual(["/issues?issue=A-1", "/issues?issue=A-1"]);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each(["https://example.com/", "mailto:hello@example.com"])(
    "opens %s in the system handler",
    async (url) => {
      const { sent, assign, link, click } = await load(`<a href="${url}">Out</a>`);

      const event = click();

      expect(link().getAttribute("href")).toBeNull();
      expect(sent).toEqual([{ kind: "open-external", url }]);
      expect(event.defaultPrevented).toBe(true);
      expect(assign).not.toHaveBeenCalled();
    },
  );

  it("ignores schemes it does not hand to the system", async () => {
    const { sent, assign, click } = await load('<a href="javascript:void(0)">No</a>');

    click();

    expect(sent).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it("does not follow the stale href of a link that became disabled", async () => {
    const { assign, link, click } = await load('<a href="/pulls">Pulls</a>');
    link().setAttribute("aria-disabled", "true");

    click();

    expect(assign).not.toHaveBeenCalled();
  });

  it("clicks a focused link once on Enter", async () => {
    const { sent, pressEnter } = await load('<a href="https://example.com/">Out</a>');

    pressEnter();

    expect(sent).toEqual([{ kind: "open-external", url: "https://example.com/" }]);
  });

  it("leaves Enter alone when the page already handled it", async () => {
    const { sent, link, pressEnter } = await load('<a href="https://example.com/">Out</a>');
    link().addEventListener("keydown", (event) => event.preventDefault());

    pressEnter();

    expect(sent).toEqual([]);
  });

  it("keeps the href of a download link", async () => {
    const { link } = await load('<a href="/report.csv" download>Report</a>');

    expect(link().getAttribute("href")).toBe("/report.csv");
    expect(link().hasAttribute("data-scuttle-href")).toBe(false);
  });

  it("hides links added later, nested or alone, and hrefs that change", async () => {
    const { win } = await load("");
    const wrapper = win.document.createElement("div");
    wrapper.innerHTML = '<span><a href="/nested">Nested</a></span>';
    const direct = win.document.createElement("a");
    direct.href = "/direct";

    win.document.body.append(wrapper, direct);
    await win.happyDOM.waitUntilComplete();
    direct.setAttribute("href", "/changed");
    await win.happyDOM.waitUntilComplete();

    expect(win.document.querySelectorAll("a[href]")).toHaveLength(0);
    expect(wrapper.querySelector("a")?.getAttribute("data-scuttle-href")).toBe("/nested");
    expect(direct.getAttribute("data-scuttle-href")).toBe("/changed");
  });

  it("leaves links untouched on platforms without the WebView2 status bar", async () => {
    const { link } = await load('<a href="/pulls">Pulls</a>', "darwin");

    expect(link().getAttribute("href")).toBe("/pulls");
  });
});
