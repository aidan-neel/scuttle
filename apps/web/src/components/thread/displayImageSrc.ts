import type { ImageSource } from "./markdownImages.ts";

/** Largest size, in CSS pixels, at which each kind of preview shows an image. */
const PREVIEWS = {
  chip: { mode: "cover", width: 24, height: 24 },
  thumbnail: { mode: "inside", width: 240, height: 176 },
  single: { mode: "inside", width: 1280, height: 480 },
  tile: { mode: "cover", width: 480, height: 304 },
} as const;

export type ImagePreview = keyof typeof PREVIEWS;

const MAX_SCALE = 3;

/** Whole steps, so a slightly different zoom level does not fetch every image again. */
const pixelScale = (): number =>
  Math.min(MAX_SCALE, Math.max(1, Math.ceil((window.devicePixelRatio || 1) * 2) / 2));

/** Asks Scuttle's server for an image at the size its preview shows it, not the size it was taken. */
export const displayImageSrc = (src: string, preview: ImagePreview): string => {
  if (src.startsWith("blob:")) return src;
  const { mode, width, height } = PREVIEWS[preview];
  const scale = pixelScale();
  const size = `${Math.ceil(width * scale)}x${Math.ceil(height * scale)}`;
  return `${src}${src.includes("?") ? "&" : "?"}${mode}=${size}`;
};

export const previewImageSrc = (source: ImageSource, src: string, preview: ImagePreview): string =>
  source.kind === "attachment" || source.kind === "local" ? displayImageSrc(src, preview) : src;
