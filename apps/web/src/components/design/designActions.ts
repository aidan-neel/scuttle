import type { DesignArtboard, DesignJsxFormat, DesignToken } from "@scuttle/contracts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { saveBlob } from "@/lib/saveBlob.ts";
import { base64ToBytes, buildPreviewSrcDoc, downloadFileName } from "./designCanvasModel.ts";

export interface PngExport {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly filePath: string | null;
}

export const downloadArtboardPng = async (artboard: DesignArtboard): Promise<PngExport> => {
  const exported = await (await getPlatformApi()).exportDesignArtboard(artboard.id, { scale: 2 });
  const blob = new Blob([base64ToBytes(exported.base64)], { type: exported.mimeType });
  saveBlob(blob, downloadFileName(artboard.name, exported.scale));
  return {
    width: exported.width,
    height: exported.height,
    scale: exported.scale,
    filePath: exported.filePath ?? null,
  };
};

export const copyArtboardJsx = async (
  artboard: DesignArtboard,
  format: DesignJsxFormat,
): Promise<void> => {
  const result = await (await getPlatformApi()).getDesignJsx(artboard.id, { format });
  await navigator.clipboard.writeText(result.code);
};

export const copyArtboardHtml = async (
  artboard: DesignArtboard,
  tokens: ReadonlyArray<DesignToken>,
): Promise<void> => {
  await navigator.clipboard.writeText(buildPreviewSrcDoc(artboard, tokens));
};
