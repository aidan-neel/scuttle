export const upsertById = <T extends { readonly id: string }>(
  items: ReadonlyArray<T>,
  next: T,
  prepend = true,
): ReadonlyArray<T> => {
  const index = items.findIndex((item) => item.id === next.id);
  if (index === -1) return prepend ? [next, ...items] : [...items, next];
  const copy = [...items];
  copy[index] = next;
  return copy;
};

export const compareIsoDesc = (a: string, b: string): number => (a === b ? 0 : b > a ? 1 : -1);

export const compareIsoAsc = (a: string, b: string): number => (a === b ? 0 : a > b ? 1 : -1);

export const upsertByUpdatedAtDesc = <
  T extends { readonly id: string; readonly updatedAt: string },
>(
  items: ReadonlyArray<T>,
  nextItem: T,
): ReadonlyArray<T> => {
  const index = items.findIndex((item) => item.id === nextItem.id);
  if (index === -1) {
    const first = items[0];
    if (first === undefined || nextItem.updatedAt >= first.updatedAt) {
      return [nextItem, ...items];
    }
    return [nextItem, ...items].toSorted((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt));
  }

  const prev = items[index];
  const before = index > 0 ? items[index - 1] : undefined;
  const after = index < items.length - 1 ? items[index + 1] : undefined;
  const unchangedOrder =
    prev?.updatedAt === nextItem.updatedAt ||
    ((before === undefined || before.updatedAt >= nextItem.updatedAt) &&
      (after === undefined || nextItem.updatedAt >= after.updatedAt));

  const copy = [...items];
  copy[index] = nextItem;
  return unchangedOrder ? copy : copy.toSorted((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt));
};
