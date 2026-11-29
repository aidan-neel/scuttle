import type { Point, Rect } from "./designCanvasModel.ts";

export interface NodeHit {
  readonly nodeId: string;
  readonly rect: Rect;
  readonly text: string;
  readonly editable: boolean;
}

const NODE_SELECTOR = "[data-scuttle-node]";

const describeNode = (node: Element): NodeHit | null => {
  const nodeId = node.getAttribute("data-scuttle-node");
  if (nodeId === null || nodeId === "") return null;
  const box = node.getBoundingClientRect();
  return {
    nodeId,
    rect: { x: box.left, y: box.top, width: box.width, height: box.height },
    text: node.textContent ?? "",
    editable: node.childElementCount === 0,
  };
};

export const hitTestNode = (
  iframe: HTMLIFrameElement | undefined,
  local: Point,
): NodeHit | null => {
  const doc = iframe?.contentDocument;
  if (doc === null || doc === undefined) return null;
  const node = doc.elementFromPoint(local.x, local.y)?.closest(NODE_SELECTOR);
  return node === null || node === undefined ? null : describeNode(node);
};

export const measureNode = (
  iframe: HTMLIFrameElement | undefined,
  nodeId: string,
): NodeHit | null => {
  const doc = iframe?.contentDocument;
  if (doc === null || doc === undefined) return null;
  const node = doc.querySelector(`[data-scuttle-node="${CSS.escape(nodeId)}"]`);
  return node === null ? null : describeNode(node);
};
