interface BoxSize {
  readonly inlineSize: number;
  readonly blockSize: number;
}

const readBoxSize = (entry: ResizeObserverEntry): BoxSize | null => {
  const border = entry.borderBoxSize?.[0];
  if (border !== undefined) {
    return { inlineSize: border.inlineSize, blockSize: border.blockSize };
  }
  const rect = entry.contentRect;
  if (rect !== undefined) {
    return { inlineSize: rect.width, blockSize: rect.height };
  }

  return null;
};

export const observedBlockSize = (
  entries: ReadonlyArray<ResizeObserverEntry>,
  target: Element,
): number | undefined => {
  const entry = entries.find((item) => item.target === target);
  return entry === undefined ? undefined : readBoxSize(entry)?.blockSize;
};

/**
 * Tracks each observed element's size and returns false when a callback only reflects horizontal
 * resizing (such as the sidebar gliding open or closed) with every target's block size unchanged.
 */
export function createBlockResizeFilter(): (
  entries: ReadonlyArray<ResizeObserverEntry>,
) => boolean {
  const previous = new WeakMap<Element, BoxSize>();

  return (entries) => {
    if (entries.length === 0) return true;

    let sawInitial = false;
    let sawUnknown = false;
    let blockChanged = false;
    let inlineChanged = false;

    for (const entry of entries) {
      const next = readBoxSize(entry);
      if (next === null) {
        sawUnknown = true;
        continue;
      }
      const prev = previous.get(entry.target);
      previous.set(entry.target, next);
      if (prev === undefined) {
        sawInitial = true;
        continue;
      }
      if (next.blockSize !== prev.blockSize) blockChanged = true;
      if (next.inlineSize !== prev.inlineSize) inlineChanged = true;
    }

    if (sawInitial || sawUnknown || blockChanged) return true;
    return !inlineChanged;
  };
}
