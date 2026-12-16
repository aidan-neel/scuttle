import type { LensBox, LensCaptureSession } from "@scuttle/contracts";
import { clampLensNumber as clamp } from "./lensCanvasModel.ts";

const HALO = "rgba(0, 0, 0, 0.72)";

const stripBase64Prefix = (base64: string): string => {
  const comma = base64.indexOf(",");
  return comma >= 0 ? base64.slice(comma + 1) : base64;
};

const loadImage = (base64: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the captured image."));
    image.src = `data:image/png;base64,${stripBase64Prefix(base64)}`;
  });

export async function renderAnnotatedLensImage(
  session: Pick<LensCaptureSession, "imageBase64" | "imageWidth" | "imageHeight">,
  boxes: ReadonlyArray<LensBox>,
): Promise<string> {
  const image = await loadImage(session.imageBase64);
  const width = Math.max(1, Math.round(session.imageWidth || image.naturalWidth));
  const height = Math.max(1, Math.round(session.imageHeight || image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("Canvas rendering is unavailable.");
  ctx.drawImage(image, 0, 0, width, height);

  const unit = Math.max(1, Math.min(width, height) / 1080);
  const hairline = Math.round(unit);
  const handle = 6 * hairline;
  const fontSize = Math.round(12 * unit);
  const badgeHeight = Math.round(20 * unit);
  const inset = Math.round(7 * unit);
  ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const box of boxes) {
    const left = clamp(Math.round(box.x * width), 0, width);
    const top = clamp(Math.round(box.y * height), 0, height);
    const right = clamp(Math.round((box.x + box.width) * width), left, width);
    const bottom = clamp(Math.round((box.y + box.height) * height), top, height);

    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.strokeStyle = HALO;
    ctx.lineWidth = 4 * hairline;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.96)";
    ctx.lineWidth = 2 * hairline;
    ctx.stroke();

    ctx.beginPath();
    for (const x of [left, right]) {
      for (const y of [top, bottom]) {
        ctx.rect(x - handle / 2, y - handle / 2, handle, handle);
      }
    }

    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.fillStyle = "white";
    ctx.fill();

    const label = String(box.index);
    const badgeWidth = Math.max(badgeHeight, Math.ceil(ctx.measureText(label).width + 10 * unit));
    const badgeLeft = clamp(left + inset, hairline, width - badgeWidth - hairline);
    const badgeTop = clamp(top + inset, hairline, height - badgeHeight - hairline);

    ctx.beginPath();
    ctx.roundRect(badgeLeft, badgeTop, badgeWidth, badgeHeight, 5 * unit);
    ctx.fillStyle = "rgba(24, 24, 27, 0.92)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = hairline;
    ctx.stroke();

    ctx.fillStyle = "white";
    ctx.fillText(label, badgeLeft + badgeWidth / 2, badgeTop + badgeHeight / 2 + fontSize * 0.04);
  }

  return stripBase64Prefix(canvas.toDataURL("image/png"));
}

export function base64PngToFile(base64: string, fileName: string): File {
  const binary = atob(stripBase64Prefix(base64));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new File([bytes], fileName, { type: "image/png" });
}
