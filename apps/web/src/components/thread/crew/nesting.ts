/** The elements in `found` that hold none of the others, in one walk up from each. */
export const innermostOf = <T extends Element>(found: ReadonlyArray<T>): Array<T> => {
  const all = new Set<Element>(found);
  const holders = new Set<Element>();
  for (const el of found) {
    for (let up = el.parentElement; up !== null; up = up.parentElement) {
      if (holders.has(up)) break;
      if (all.has(up)) holders.add(up);
    }
  }

  return found.filter((el) => !holders.has(el));
};

/** The elements in `found` that sit inside none of the others. */
export const outermostOf = <T extends Element>(found: ReadonlyArray<T>): Array<T> => {
  const all = new Set<Element>(found);
  const insideAny = (el: Element) => {
    for (let up = el.parentElement; up !== null; up = up.parentElement) {
      if (all.has(up)) return true;
    }
    return false;
  };

  return found.filter((el) => !insideAny(el));
};
