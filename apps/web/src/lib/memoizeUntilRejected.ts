/** Shares one pending or fulfilled promise from `create`, but forgets a rejected one so the next call tries again. */
export const memoizeUntilRejected = <T>(create: () => Promise<T>): (() => Promise<T>) => {
  let current: Promise<T> | null = null;

  return () => {
    if (current !== null) return current;

    const created = create();
    current = created;
    created.catch(() => {
      if (current === created) current = null;
    });
    return created;
  };
};
