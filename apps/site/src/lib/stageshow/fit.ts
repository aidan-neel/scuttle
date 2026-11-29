export type Layout = "wide" | "compact";

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface StageFrame extends Size {
  readonly layout: Layout;
  readonly scale: number;
}

export const fitStage = (
  box: Size,
  sizes: Readonly<Record<Layout, Size>>,
  compactBelow: number,
): StageFrame => {
  const layout: Layout = box.width < compactBelow ? "compact" : "wide";
  const min = sizes[layout];
  if (box.width <= 0 || box.height <= 0) return { ...min, layout, scale: 1 };
  const scale = Math.min(1, box.width / min.width, box.height / min.height);
  return {
    height: Math.max(min.height, box.height / scale),
    layout,
    scale,
    width: Math.max(min.width, box.width / scale),
  };
};
