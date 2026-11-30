export type PanelLayout = "beside" | "stacked" | "cover";

interface PanelArea {
  readonly width: number;
  readonly height: number;
  readonly remPx: number;
}

const BESIDE_MIN_WIDTH_REM = 45;

/** Room for the composer (9rem with its location bar), a tray that scrolls above it, and a strip of conversation. */
const STACKED_HALF_REM = 30;

export const measurePanelLayout = ({ width, height, remPx }: PanelArea): PanelLayout => {
  if (width >= BESIDE_MIN_WIDTH_REM * remPx) return "beside";
  return height >= 2 * STACKED_HALF_REM * remPx ? "stacked" : "cover";
};

/** An on-screen keyboard changes only the height, so a field in use keeps its layout until it is done. */
export const nextPanelLayout = (
  current: PanelLayout,
  measured: PanelLayout,
  typing: boolean,
): PanelLayout => (typing && current !== "beside" && measured !== "beside" ? current : measured);
