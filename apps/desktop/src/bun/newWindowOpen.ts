import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const NewWindowOpenEvent = Schema.Struct({
  data: Schema.Struct({
    detail: Schema.Union([
      Schema.String,
      Schema.Struct({
        url: Schema.String,
        isSPANavigation: Schema.optional(Schema.Boolean),
      }),
    ]),
  }),
});

const decodeEvent = Schema.decodeUnknownOption(NewWindowOpenEvent);

export type NewWindowOpenTarget =
  | { readonly kind: "external"; readonly url: string }
  | { readonly kind: "in-app"; readonly href: string }
  | { readonly kind: "ignored" };

const IGNORED: NewWindowOpenTarget = { kind: "ignored" };
const APP_PROTOCOLS = new Set(["http:", "https:", "views:"]);
const EXTERNAL_PROTOCOLS = new Set(["http:", "https:"]);

const isAppUrl = (target: URL, app: URL | null): boolean =>
  app !== null &&
  APP_PROTOCOLS.has(app.protocol) &&
  target.protocol === app.protocol &&
  target.host === app.host;

const toRouterHref = (target: URL): string => {
  if (target.protocol === "views:" && target.hash.startsWith("#/")) {
    return target.hash.slice(1);
  }

  return `${target.pathname}${target.search}${target.hash}`;
};

/**
 * Electrobun's preload swallows ⌘/Ctrl-clicks on anchors and reports them as
 * `new-window-open`. It also reports router pushes made while ⌘ is held
 * (`isSPANavigation`); the router has already moved, so those are dropped.
 */
export const classifyNewWindowOpen = (event: unknown, appUrl: string): NewWindowOpenTarget => {
  const decoded = Option.getOrUndefined(decodeEvent(event));
  if (decoded === undefined) return IGNORED;

  const { detail } = decoded.data;
  const request = typeof detail === "string" ? { url: detail, isSPANavigation: false } : detail;
  if (request.isSPANavigation === true) return IGNORED;

  const target = URL.parse(request.url);
  if (target === null) return IGNORED;

  if (isAppUrl(target, URL.parse(appUrl))) {
    return { kind: "in-app", href: toRouterHref(target) };
  }

  return EXTERNAL_PROTOCOLS.has(target.protocol) ? { kind: "external", url: target.href } : IGNORED;
};

interface NewWindowOpenHost {
  readonly webviewId: number;
  readonly webview?: { readonly executeJavascript: (code: string) => void } | undefined;
}

export const attachNewWindowOpen = (options: {
  readonly window: NewWindowOpenHost;
  readonly appUrl: () => string;
  readonly subscribe: (eventName: string, listener: (event: unknown) => void) => void;
  readonly openExternal: (url: string) => void;
}): void => {
  options.subscribe(`new-window-open-${options.window.webviewId}`, (event) => {
    const target = classifyNewWindowOpen(event, options.appUrl());
    if (target.kind === "external") {
      options.openExternal(target.url);
      return;
    }

    if (target.kind === "in-app") {
      const payload = JSON.stringify({ kind: "navigate", href: target.href });
      try {
        options.window.webview?.executeJavascript(`window.__scuttleDesktopEmit?.(${payload});`);
      } catch {
        // Ignore if the webview is navigating or already disposed.
      }
    }
  });
};
