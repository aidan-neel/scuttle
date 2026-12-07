import { type DeviceHubTarget, hubHttpUrl } from "./deviceApi.ts";

export interface AxElement {
  readonly id: string;
  readonly label: string;
  readonly role: string;
  /** 0..1 of the device screen on both axes. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const ELEMENT_LIMIT = 400;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const num = (value: unknown, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Flattens serve-sim's nested accessibility tree, dropping nodes that cover the whole screen. */
export const flattenIosAx = (roots: ReadonlyArray<unknown>): ReadonlyArray<AxElement> => {
  const first = roots[0];
  const rootFrame = isRecord(first) && isRecord(first.frame) ? first.frame : {};
  const screenWidth = Math.max(1, num(rootFrame.width, 1));
  const screenHeight = Math.max(1, num(rootFrame.height, 1));
  const elements: Array<AxElement> = [];

  const visit = (node: unknown, path: string) => {
    if (elements.length >= ELEMENT_LIMIT || !isRecord(node) || !isRecord(node.frame)) return;
    const { frame } = node;
    const width = num(frame.width);
    const height = num(frame.height);
    const fullScreen = Math.abs(width - screenWidth) < 0.5 && Math.abs(height - screenHeight) < 0.5;
    if (!fullScreen && width > 0 && height > 0) {
      elements.push({
        id: text(node.AXUniqueId) || path,
        label: text(node.AXLabel),
        role: text(node.type),
        x: num(frame.x) / screenWidth,
        y: num(frame.y) / screenHeight,
        width: width / screenWidth,
        height: height / screenHeight,
      });
    }
    const children = Array.isArray(node.children) ? node.children : [];
    children.forEach((child, index) => visit(child, `${path}.${index}`));
  };
  roots.forEach((root, index) => visit(root, String(index)));

  return elements;
};

/** Reads serve-emu's flat node list, keeping labelled or clickable nodes. */
export const flattenAndroidAx = (nodes: ReadonlyArray<unknown>): ReadonlyArray<AxElement> => {
  const bounded = nodes.filter(
    (node): node is Record<string, unknown> & { bounds: Record<string, unknown> } =>
      isRecord(node) && isRecord(node.bounds),
  );
  const root = bounded[0]?.bounds ?? {};
  const screenWidth = Math.max(1, num(root.right, 1));
  const screenHeight = Math.max(1, num(root.bottom, 1));

  return bounded.slice(1, ELEMENT_LIMIT + 1).flatMap((node, index): Array<AxElement> => {
    const left = num(node.bounds.left);
    const top = num(node.bounds.top);
    const width = (num(node.bounds.right, left) - left) / screenWidth;
    const height = (num(node.bounds.bottom, top) - top) / screenHeight;
    const label = text(node.text) || text(node.contentDescription);
    if (width >= 0.95 && height >= 0.9) return [];
    if (label === "" && node.clickable !== true) return [];

    return [
      {
        id: text(node.id) || String(index),
        label,
        role: text(node.className).split(".").at(-1) ?? "",
        x: left / screenWidth,
        y: top / screenHeight,
        width,
        height,
      },
    ];
  });
};

export const fetchAxElements = async (
  target: DeviceHubTarget,
  signal: AbortSignal,
): Promise<ReadonlyArray<AxElement>> => {
  const url =
    target.platform === "ios"
      ? hubHttpUrl(target, `/helper/${encodeURIComponent(target.deviceId)}/ax`)
      : hubHttpUrl(target, "/api/accessibility", { device: target.deviceId });
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`The accessibility tree answered ${response.status}.`);
  const payload: unknown = await response.json();
  if (target.platform === "ios") return Array.isArray(payload) ? flattenIosAx(payload) : [];

  return isRecord(payload) && Array.isArray(payload.nodes) ? flattenAndroidAx(payload.nodes) : [];
};
