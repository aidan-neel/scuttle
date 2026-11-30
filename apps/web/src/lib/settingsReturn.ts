import { tabFromPathname } from "./workspaceTabs.ts";

export const SETTINGS_RETURN_KEY = "scuttle.settingsReturn.v1";
const FALLBACK = "/";
const IN_APP_ORIGIN = "http://app.invalid";

export type ReturnStorage = Pick<Storage, "getItem" | "setItem">;

export interface ReturnWorkspace {
  readonly loading: boolean;
  readonly error: string | null;
  readonly threads: ReadonlyArray<{ readonly id: string }>;
  readonly agents: ReadonlyArray<{ readonly id: string; readonly primaryThreadId: string }>;
}

export const isSettingsPath = (pathname: string): boolean =>
  pathname === "/settings" || pathname.startsWith("/settings/");

const parseReturnHref = (href: string | null): URL | null => {
  if (href === null || !href.startsWith("/") || !URL.canParse(href, IN_APP_ORIGIN)) return null;
  const url = new URL(href, IN_APP_ORIGIN);
  const leavesApp = url.origin !== IN_APP_ORIGIN || url.pathname.startsWith("//");
  return leavesApp || isSettingsPath(url.pathname) ? null : url;
};

const isRemovedPage = (pathname: string, workspace: ReturnWorkspace): boolean => {
  if (workspace.loading || workspace.error !== null) return false;
  const tab = tabFromPathname(pathname);
  if (tab === null) return false;
  if (tab.kind === "agent") return !workspace.agents.some((agent) => agent.id === tab.agentId);
  return !(
    workspace.threads.some((thread) => thread.id === tab.threadId) ||
    workspace.agents.some((agent) => agent.primaryThreadId === tab.threadId)
  );
};

export const resolveSettingsReturn = (saved: string | null, workspace: ReturnWorkspace): string => {
  const url = parseReturnHref(saved);
  if (url === null || isRemovedPage(url.pathname, workspace)) return FALLBACK;
  return `${url.pathname}${url.search}${url.hash}`;
};

// sessionStorage is per tab and survives a reload, but throws in restricted browser contexts.
const tabStorage = (): ReturnStorage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

export const rememberSettingsReturn = (
  href: string,
  storage: ReturnStorage | null = tabStorage(),
): void => {
  if (parseReturnHref(href) === null) return;
  try {
    storage?.setItem(SETTINGS_RETURN_KEY, href);
  } catch {
    return;
  }
};

export const readSettingsReturn = (storage: ReturnStorage | null = tabStorage()): string | null => {
  try {
    return storage?.getItem(SETTINGS_RETURN_KEY) ?? null;
  } catch {
    return null;
  }
};
