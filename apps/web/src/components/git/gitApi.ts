import { LOCAL, targetBaseUrl } from "@/lib/workspaceScope.ts";
import {
  type WorkspaceTarget,
  createScuttleGitApi,
  type ScuttleGitApi,
} from "@scuttle/client-runtime";
import type { MouseEvent } from "react";
import { getDesktopBridge, resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";

let pending: Promise<ScuttleGitApi> | null = null;

export const getGitApi = (target: WorkspaceTarget = LOCAL): Promise<ScuttleGitApi> => {
  if (target.kind === "remote") return targetBaseUrl(target).then(createScuttleGitApi);
  pending ??= resolveDesktopServerUrl().then(createScuttleGitApi);
  return pending;
};

export const openExternalUrl = (url: string): void => {
  const bridge = getDesktopBridge();
  if (bridge !== null) {
    void bridge.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
};

const EXTERNAL_PROTOCOLS = new Set(["http:", "https:"]);

export const externalHref = (raw: string | null): string | null => {
  const url = raw === null ? null : URL.parse(raw);
  return url !== null && EXTERNAL_PROTOCOLS.has(url.protocol) ? url.href : null;
};

/** WKWebView drops `target="_blank"` clicks, so desktop hands external links to the OS browser. */
export const openExternalLinkClick = (event: MouseEvent<HTMLAnchorElement>): void => {
  if (getDesktopBridge() === null || event.defaultPrevented || event.button !== 0) return;

  const href = externalHref(event.currentTarget.getAttribute("href"));
  if (href === null) return;

  event.preventDefault();
  openExternalUrl(href);
};
