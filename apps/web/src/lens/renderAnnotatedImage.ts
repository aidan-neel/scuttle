import type { LensBox, LensCaptureSession } from "@scuttle/contracts";

const ORANGE = "#f97316";
const ORANGE_FILL = "rgba(249, 115, 22, 0.09)";
const HALO = "rgba(9, 9, 11, 0.78)";
const BADGE_TEXT = "#09090b";

const stripBase64Prefix = (base64: string): string => {
  const comma = base64.indexOf(",");
  return comma >= 0 ? base64.slice(comma + 1) : base64;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max));

const roundedRectPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) => {
  const r = Math.min(Math.max(radius, 0), width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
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

  const unit = Math.max(0.75, Math.min(width, height) / 1080);
  const border = Math.max(2, 3 * unit);
  const haloWidth = border + Math.max(3, 4 * unit);
  const radius = Math.max(4, 8 * unit);
  const fontSize = Math.max(12, 17 * unit);
  const badgeHeight = Math.max(20, 28 * unit);
  const badgePad = Math.max(6, 9 * unit);
  const badgeGap = Math.max(2, 3 * unit);
  const badgeMax = Math.max(4, 4 * unit);

  for (const box of boxes) {
    const left = clamp(box.x * width, 0, width);
    const top = clamp(box.y * height, 0, height);
    const right = clamp((box.x + box.width) * width, 0, width);
    const bottom = clamp((box.y + box.height) * height, 0, height);
    const boxWidth = Math.max(0, right - left);
    const boxHeight = Math.max(0, bottom - top);

    roundedRectPath(ctx, left, top, boxWidth, boxHeight, radius);
    ctx.fillStyle = ORANGE_FILL;
    ctx.fill();

    roundedRectPath(ctx, left, top, boxWidth, boxHeight, radius);
    ctx.lineJoin = "round";
    ctx.strokeStyle = HALO;
    ctx.lineWidth = haloWidth;
    ctx.stroke();

    roundedRectPath(ctx, left, top, boxWidth, boxHeight, radius);
    ctx.strokeStyle = ORANGE;
    ctx.lineWidth = border;
    ctx.stroke();

    const label = String(box.index);
    ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
    const labelWidth = ctx.measureText(label).width;
    const badgeWidth = Math.max(badgeHeight, labelWidth + badgePad * 2);
    const badgeLeft = clamp(left, badgeMax, width - badgeWidth - badgeMax);
    const badgeTop = clamp(top - badgeHeight - badgeGap, badgeMax, height - badgeHeight - badgeMax);

    roundedRectPath(ctx, badgeLeft, badgeTop, badgeWidth, badgeHeight, badgeHeight / 2);
    ctx.fillStyle = ORANGE;
    ctx.fill();
    roundedRectPath(ctx, badgeLeft, badgeTop, badgeWidth, badgeHeight, badgeHeight / 2);
    ctx.strokeStyle = HALO;
    ctx.lineWidth = Math.max(1.5, border * 0.7);
    ctx.stroke();

    ctx.fillStyle = BADGE_TEXT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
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
