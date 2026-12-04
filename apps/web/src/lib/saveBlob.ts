import { DESKTOP_SAVE_FILE_MAX_BYTES, type DesktopBridge } from "@scuttle/contracts";
import { getDesktopBridge } from "./desktopBridge.ts";

export type SavedBlob =
  | { readonly kind: "downloaded" }
  | { readonly kind: "saved"; readonly path: string; readonly fileName: string };

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file to save."));
    reader.readAsDataURL(blob);
  });

// WKWebView has no download handling for blob: links, so a synthetic <a download> there saves nothing and wedges the window.
const saveOnDesktop = async (
  bridge: DesktopBridge,
  blob: Blob,
  fileName: string,
): Promise<SavedBlob> => {
  if (bridge.saveFile === undefined) {
    throw new Error("This version of the desktop app can't save files. Update Scuttle and retry.");
  }
  if (blob.size > DESKTOP_SAVE_FILE_MAX_BYTES) {
    throw new Error(
      `${fileName} is larger than the ${DESKTOP_SAVE_FILE_MAX_BYTES / 1024 / 1024} MB the desktop app can save.`,
    );
  }

  const saved = await bridge.saveFile({ fileName, base64: await blobToBase64(blob) });

  return { kind: "saved", ...saved };
};

export const saveBlob = async (blob: Blob, fileName: string): Promise<SavedBlob> => {
  const bridge = getDesktopBridge();
  if (bridge !== null) return saveOnDesktop(bridge, blob, fileName);

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { kind: "downloaded" };
};
