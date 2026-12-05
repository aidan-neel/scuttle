import { useEffect, useState } from "react";
import {
  attachmentUrl,
  type EmbedOf,
  getCachedAttachmentBaseUrl,
  resolveAttachmentBaseUrl,
} from "@/components/home/composerEmbeds.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";

/** Builds attachment URLs; on desktop they are undefined until the server address is known. */
export const useAttachmentSrc = (needed: boolean): ((id: string) => string | undefined) => {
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

  return (id) => (!isDesktop || baseUrl !== undefined ? attachmentUrl(id, baseUrl) : undefined);
};

export const useEmbedImageSrc = (embed: EmbedOf<"image">): string | undefined => {
  const id = embed.attachment.id;
  const src = useAttachmentSrc(embed.previewUrl === null && id !== undefined);
  if (embed.previewUrl !== null) return embed.previewUrl;

  return id === undefined ? undefined : src(id);
};
