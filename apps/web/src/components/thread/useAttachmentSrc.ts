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

interface EmbedImageSrc {
  readonly src: string | undefined;
  readonly onError: () => void;
}

/** A local preview that stops loading, such as a released blob URL, falls back to the stored upload. */
export const useEmbedImageSrc = (embed: EmbedOf<"image">): EmbedImageSrc => {
  const id = embed.attachment.id;
  const [failed, setFailed] = useState<ReadonlyArray<string>>([]);
  const preview =
    embed.previewUrl !== null && !failed.includes(embed.previewUrl) ? embed.previewUrl : null;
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
