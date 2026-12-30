import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

export interface DisplayBounds {
  readonly mode: "inside" | "cover";
  readonly width: number;
  readonly height: number;
}

interface EncodedImage {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
}

const MAX_SIDE = 4_096;
// Decoding needs four bytes a pixel, so a larger picture goes out as it is stored.
const MAX_PIXELS = 50_000_000;
const RESIZABLE = new Set(["image/png", "image/jpeg", "image/webp", "image/bmp"]);
const decoding = Semaphore.makeUnsafe(2);

/** Reads `?inside=WxH` (fit within) or `?cover=WxH` (fill, for cropped previews), in device pixels. */
export const readDisplayBounds = (params: URLSearchParams): DisplayBounds | null => {
  for (const mode of ["inside", "cover"] as const) {
    const match = /^(\d{1,4})x(\d{1,4})$/.exec(params.get(mode) ?? "");
    if (match === null) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE)
      return { mode, width, height };
  }
  return null;
};

/** Resizing keeps only the first frame, so moving pictures go out whole. */
const isAnimated = ({ bytes, mimeType }: EncodedImage): boolean => {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 65_536));
  if (mimeType === "image/png") return head.includes("acTL", 0, "latin1");
  return (
    mimeType === "image/webp" &&
    head.toString("latin1", 12, 16) === "VP8X" &&
    ((head[20] ?? 0) & 0x02) !== 0
  );
};

const shrink = async (image: EncodedImage, bounds: DisplayBounds): Promise<EncodedImage> => {
  const source = new Bun.Image(image.bytes, { maxPixels: MAX_PIXELS });
  const { width, height } = await source.metadata();
  const fits = [bounds.width / width, bounds.height / height] as const;
  const scale = bounds.mode === "inside" ? Math.min(...fits) : Math.max(...fits);
  if (scale >= 1) return image;
  const bytes = await source
    .resize(Math.ceil(width * scale), Math.ceil(height * scale))
    .webp({ quality: 90 })
    .bytes();
  return { bytes, mimeType: "image/webp" };
};

/**
 * The picture at the size it is shown. A browser keeps every picture it has drawn decoded, so a
 * thread of full-size screenshots shown as previews costs it hundreds of megabytes.
 */
export const fitForDisplay = <A extends EncodedImage>(
  image: A,
  bounds: DisplayBounds | null,
): Effect.Effect<A | EncodedImage> => {
  if (bounds === null || !RESIZABLE.has(image.mimeType) || isAnimated(image))
    return Effect.succeed(image);
  return Effect.tryPromise(() => shrink(image, bounds)).pipe(
    decoding.withPermits(1),
    Effect.orElseSucceed(() => image),
  );
};
