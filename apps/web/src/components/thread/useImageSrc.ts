import { useWorkspaceTarget, scopedKey, LOCAL } from "@/lib/workspaceScope.ts";
import {
  createScuttleApiClient,
  resolveTargetAssetUrl,
  resolveTargetApiBaseUrl,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import { useEffect, useState } from "react";
import { attachmentUrl } from "@/components/home/composerEmbeds.ts";
import type { ImageSource } from "./markdownImages.ts";
import { type ServerBaseUrl, useServerBaseUrl } from "./useAttachmentSrc.ts";

export type ImageSrc =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly src: string }
  | { readonly kind: "unavailable" };

const LOADING: ImageSrc = { kind: "loading" };
const UNAVAILABLE: ImageSrc = { kind: "unavailable" };

const localImageUrl = (
  threadId: string,
  path: string,
  baseUrl: string | undefined,
  target: WorkspaceTarget,
): string =>
  resolveTargetAssetUrl(
    baseUrl ?? "",
    target,
    `/api/threads/${encodeURIComponent(threadId)}/local-image?path=${encodeURIComponent(path)}`,
  );

// Asking first keeps paths the server refuses from showing up as failed image requests.
const pendingChecks = new Map<string, Promise<boolean>>();
const settledChecks = new Map<string, boolean>();

const checkKey = (threadId: string, path: string) => `${threadId}\n${path}`;

const checkViewable = (
  threadId: string,
  path: string,
  baseUrl: string | undefined,
  target: WorkspaceTarget,
) => {
  const key = scopedKey(target, checkKey(threadId, path));
  let viewable = pendingChecks.get(key);
  if (viewable === undefined) {
    viewable = createScuttleApiClient(resolveTargetApiBaseUrl(baseUrl ?? "", target))
      .getLocalImageStatus(threadId, path)
      .then(
        (status) => status.kind === "viewable",
        () => false,
      )
      .then((ok) => {
        settledChecks.set(key, ok);
        return ok;
      });
    pendingChecks.set(key, viewable);
  }
  return { url: localImageUrl(threadId, path, baseUrl, target), viewable };
};

/** False once the server has said it cannot show this local path; true while it is unknown. */
export const mayShowLocalImage = (
  threadId: string | null,
  path: string,
  target: WorkspaceTarget = LOCAL,
): boolean =>
  threadId !== null && settledChecks.get(scopedKey(target, checkKey(threadId, path))) !== false;

const useLocalImageSrc = (
  threadId: string | null,
  path: string | null,
  base: ServerBaseUrl,
): ImageSrc => {
  const target = useWorkspaceTarget();
  const [checked, setChecked] = useState<{ readonly url: string; readonly ok: boolean } | null>(
    null,
  );
  const { ready } = base;
  const baseUrl = base.ready ? base.url : undefined;

  useEffect(() => {
    if (threadId === null || path === null || !ready) return;
    let active = true;
    const { url, viewable } = checkViewable(threadId, path, baseUrl, target);
    void viewable.then((ok) => {
      if (active) setChecked({ url, ok });
    });
    return () => {
      active = false;
    };
  }, [threadId, path, ready, baseUrl, target]);

  if (threadId === null || path === null) return UNAVAILABLE;
  if (!ready) return LOADING;
  const url = localImageUrl(threadId, path, baseUrl, target);
  if (checked?.url !== url) return LOADING;
  return checked.ok ? { kind: "ready", src: url } : UNAVAILABLE;
};

/** Where an image loads from, once the server address and, for local paths, the server's say-so are known. */
export const useImageSrc = (source: ImageSource | undefined, threadId: string | null): ImageSrc => {
  const target = useWorkspaceTarget();
  const base = useServerBaseUrl(source?.kind === "attachment" || source?.kind === "local");
  const local = useLocalImageSrc(threadId, source?.kind === "local" ? source.path : null, base);
  switch (source?.kind) {
    case undefined:
    case "blocked":
      return UNAVAILABLE;
    case "remote":
      return { kind: "ready", src: source.url };
    case "attachment":
      return base.ready
        ? { kind: "ready", src: attachmentUrl(source.id, base.url, target) }
        : LOADING;
    case "local":
      return local;
  }
};
