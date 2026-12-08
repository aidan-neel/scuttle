import { type ComponentType, createElement, type LazyExoticComponent, lazy } from "react";

const failedResets = new Set<() => void>();

/**
 * Like `React.lazy`, but a rejected import is not cached forever: after `retryFailedLazyImports()`
 * the next render calls the loader again, so a stale or offline chunk can recover without a reload.
 */
export function retryableLazy<P extends object>(
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
  const create = (): LazyExoticComponent<ComponentType<P>> =>
    lazy(() =>
      load().then(
        (component) => ({ default: component }),
        (error: unknown) => {
          failedResets.add(reset);
          throw error;
        },
      ),
    );
  let current = create();
  const reset = () => {
    current = create();
  };

  return function RetryableLazy(props: P) {
    return createElement(current, props);
  };
}

export function retryFailedLazyImports() {
  for (const reset of failedResets) reset();
  failedResets.clear();
}
