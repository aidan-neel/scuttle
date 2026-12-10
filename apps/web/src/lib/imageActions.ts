import { openExternalUrl } from "@/components/git/gitApi.ts";
import type { GalleryImage } from "@/components/thread/markdownImages.ts";
import { saveBlob, type SavedBlob } from "./saveBlob.ts";

export type SaveImageResult = SavedBlob | { readonly kind: "opened-externally" };

export interface ImageActionDeps {
  readonly fetchImageBlob?: (src: string) => Promise<Blob | null>;
  readonly convertToPng?: (blob: Blob) => Promise<Blob>;
  readonly writeClipboardImage?: (blob: Blob) => Promise<void>;
  readonly writeClipboardText?: (text: string) => Promise<void>;
  readonly saveBlob?: (blob: Blob, name: string) => Promise<SavedBlob>;
  readonly openExternal?: (url: string) => void;
}

// A cached <img> response carries no CORS headers, so the desktop window must refetch it.
export const fetchImageBlob = async (src: string): Promise<Blob | null> => {
  try {
    const response = await fetch(src, { cache: "no-store" });

    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
};

const canvasToPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob !== null) resolve(blob);
      else reject(new Error("The image could not be converted for copying."));
    }, "image/png");
  });

const drawToPng = async (
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
): Promise<Blob> => {
  const canvas = document.createElement("canvas");
  const safeWidth = width > 0 ? width : 512;
  const safeHeight = height > 0 ? height : 512;
  canvas.width = safeWidth;
  canvas.height = safeHeight;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("The image could not be converted for copying.");
  context.drawImage(source, 0, 0, safeWidth, safeHeight);

  return canvasToPng(canvas);
};

const loadImageElement = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image could not be read for copying."));
    image.src = url;
  });

/** PNG passes through; other types are redrawn as PNG because some clipboard implementations reject them. */
export const convertImageBlobToPng = async (blob: Blob): Promise<Blob> => {
  const type = blob.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (type === "image/png") return blob;
  if (type !== "" && !type.startsWith("image/")) {
    throw new Error("The image could not be converted for copying.");
  }

  const url = URL.createObjectURL(blob);
  try {
    let bitmap: ImageBitmap | null = null;

    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(blob);
      } catch {
        bitmap = null;
      }
    }

    if (bitmap !== null) {
      try {
        return await drawToPng(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    }

    const image = await loadImageElement(url);

    return drawToPng(image, image.naturalWidth, image.naturalHeight);
  } catch (error) {
    if (error instanceof Error && error.message.includes("converted")) throw error;
    throw new Error("The image could not be converted for copying.", { cause: error });
  } finally {
    URL.revokeObjectURL(url);
  }
};

const defaultWriteClipboardImage = async (blob: Blob): Promise<void> => {
  if (typeof ClipboardItem === "undefined" || navigator.clipboard?.write === undefined) {
    throw new Error("Copying images isn't supported in this browser.");
  }
  await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
};

const defaultWriteClipboardText = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText === undefined) {
    throw new Error("Copying links isn't supported in this browser.");
  }
  await navigator.clipboard.writeText(text);
};

export const copyImageToClipboard = async (
  src: string,
  deps: ImageActionDeps = {},
): Promise<void> => {
  const fetchBlob = deps.fetchImageBlob ?? fetchImageBlob;
  const blob = await fetchBlob(src);
  if (blob === null) throw new Error("The image could not be loaded for copying.");

  const convert = deps.convertToPng ?? convertImageBlobToPng;
  let png: Blob;
  try {
    png = await convert(blob);
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error("The image could not be converted for copying.", { cause: error });
  }

  const write = deps.writeClipboardImage ?? defaultWriteClipboardImage;
  try {
    await write(png);
  } catch (error) {
    if (error instanceof Error && error.message.includes("isn't supported")) throw error;
    throw new Error("The image could not be copied.", { cause: error });
  }
};

const absoluteUrl = (value: string): string => {
  try {
    return new URL(value, window.location.href).href;
  } catch {
    return URL.parse(value)?.href ?? value;
  }
};

export const saveImage = async (
  src: string,
  name: string,
  deps: ImageActionDeps = {},
): Promise<SaveImageResult> => {
  const fetchBlob = deps.fetchImageBlob ?? fetchImageBlob;
  const blob = await fetchBlob(src);
  if (blob === null) {
    const open = deps.openExternal ?? openExternalUrl;
    open(absoluteUrl(src));

    return { kind: "opened-externally" };
  }

  const save = deps.saveBlob ?? saveBlob;

  return save(blob, name);
};

export const copyableImageLink = (
  image: GalleryImage,
  resolvedSrc?: string | undefined,
): string | null => {
  switch (image.source.kind) {
    case "remote":
      return absoluteUrl(image.source.url);
    case "local":
      return image.source.path;
    case "attachment":
      return resolvedSrc === undefined ? null : absoluteUrl(resolvedSrc);
    case "blocked":
      return null;
  }
};

export const externalImageUrl = (image: GalleryImage): string | null =>
  image.source.kind === "remote" ? absoluteUrl(image.source.url) : null;

export const openImageExternally = (image: GalleryImage, deps: ImageActionDeps = {}): boolean => {
  const url = externalImageUrl(image);
  if (url === null) return false;
  (deps.openExternal ?? openExternalUrl)(url);

  return true;
};

export const copyImageLink = async (
  image: GalleryImage,
  resolvedSrc?: string | undefined,
  deps: ImageActionDeps = {},
): Promise<string> => {
  const link = copyableImageLink(image, resolvedSrc);
  if (link === null) throw new Error("There is no link or path to copy for this image.");
  const write = deps.writeClipboardText ?? defaultWriteClipboardText;
  try {
    await write(link);
  } catch (error) {
    if (error instanceof Error && error.message.includes("isn't supported")) throw error;
    throw new Error("The link could not be copied.", { cause: error });
  }

  return link;
};
