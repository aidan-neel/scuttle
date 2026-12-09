interface MemoNode<R> {
  readonly next: WeakMap<object, MemoNode<R>>;
  result: { readonly value: R } | null;
}

/**
 * Caches `compute` per combination of argument references. A store selector that derives from
 * slices an event left alone then answers in a few lookups, with no work and no new value.
 */
export const memoByRefs = <Args extends ReadonlyArray<object>, R>(
  compute: (...args: Args) => R,
): ((...args: Args) => R) => {
  const root: MemoNode<R> = { next: new WeakMap(), result: null };

  return (...args) => {
    let node = root;
    for (const arg of args) {
      let child = node.next.get(arg);
      if (child === undefined) {
        child = { next: new WeakMap(), result: null };
        node.next.set(arg, child);
      }
      node = child;
    }
    node.result ??= { value: compute(...args) };

    return node.result.value;
  };
};
