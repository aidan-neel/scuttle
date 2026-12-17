import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useEffect, useState } from "react";
import {
  attachmentUrl,
  type EmbedOf,
  getCachedAttachmentBaseUrl,
  resolveAttachmentBaseUrl,
} from "@/components/home/composerEmbeds.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";

export type ServerBaseUrl =
  | { readonly ready: false }
  | { readonly ready: true; readonly url?: string };

/** On desktop the server address is unknown until the bridge reports it; on web it is the page origin. */
export const useServerBaseUrl = (needed: boolean): ServerBaseUrl => {
  const isDesktop = getDesktopBridge() !== null;
  const [baseUrl, setBaseUrl] = useState<string | undefined>(getCachedAttachmentBaseUrl);
  const pending = needed && isDesktop && baseUrl === undefined;

  useEffect(() => {
    if (!pending) return;
    let active = true;
    void resolveAttachmentBaseUrl().then((url) => {
      if (active && url !== undefined) setBaseUrl(url);
    });
    return () => {
      active = false;
    };
  }, [pending]);

  if (isDesktop && baseUrl === undefined) return { ready: false };
  return baseUrl === undefined ? { ready: true } : { ready: true, url: baseUrl };
};

/** Builds attachment URLs; on desktop they are undefined until the server address is known. */
export const useAttachmentSrc = (needed: boolean): ((id: string) => string | undefined) => {
  const target = useWorkspaceTarget();
  const base = useServerBaseUrl(needed);
  return (id) => (base.ready ? attachmentUrl(id, base.url, target) : undefined);
};

interface EmbedImageSrc {
  readonly src: string | undefined;
  readonly onError: () => void;
}

/** A local preview that stops loading, such as a released blob URL, falls back to the stored upload. */
export const useEmbedImageSrc = (embed: EmbedOf<"image"> | EmbedOf<"lens">): EmbedImageSrc => {
  const id = embed.attachment.id;
  const [failed, setFailed] = useState<ReadonlyArray<string>>([]);
  const preview =
    embed.previewUrl?.startsWith("blob:") && !failed.includes(embed.previewUrl)
      ? embed.previewUrl
      : null;
  const storedSrc = useAttachmentSrc(preview === null && id !== undefined);
  const candidate = preview ?? (id === undefined ? undefined : storedSrc(id));
  const src = candidate !== undefined && failed.includes(candidate) ? undefined : candidate;

  return {
    src,
    onError: () => {
      if (src !== undefined) setFailed((previous) => [...previous, src]);
    },
  };
};
