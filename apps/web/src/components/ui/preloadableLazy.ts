import { type ComponentType, createElement, type ReactElement, useState } from "react";
import { retryableLazy } from "@/lib/retryableLazy.ts";

export interface PreloadableComponent<P extends object> {
  (props: P): ReactElement;
  readonly preload: () => Promise<void>;
}

/**
 * A lazily loaded component that renders synchronously once its chunk has loaded: no Suspense, no
 * fallback frame, no reveal throttle. Before that it suspends like `React.lazy`. Call `preload()`
 * on idle, hover, or focus so the first open is already synchronous.
 */
export function preloadableLazy<P extends object>(
  load: () => Promise<ComponentType<P>>,
): PreloadableComponent<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;

  const start = (): Promise<ComponentType<P>> => {
    pending ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };

  const Suspending = retryableLazy(start);

  // An instance keeps the path it mounted with, so a chunk landing mid-life never remounts it.
  function PreloadableLazy(props: P): ReactElement {
    const [direct] = useState(() => loaded);
    return direct === null ? createElement(Suspending, props) : createElement(direct, props);
  }

  PreloadableLazy.preload = () =>
    start().then(
      () => undefined,
      () => undefined,
    );

  return PreloadableLazy;
}

const IDLE_TIMEOUT_MS = 1500;
const FALLBACK_DELAY_MS = 200;

/** Runs `task` when the main thread is idle, or after a short delay where idle callbacks are missing. */
export function whenIdle(task: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS });
    return () => window.cancelIdleCallback(handle);
  }
  const timer = window.setTimeout(task, FALLBACK_DELAY_MS);
  return () => window.clearTimeout(timer);
}

export const hasPreload = (value: unknown): value is { readonly preload: () => Promise<void> } =>
  typeof value === "function" && "preload" in value && typeof value.preload === "function";

/** Preloads the components once the browser is idle. Returns a cancel for effect cleanup. */
export const preloadWhenIdle = (...components: ReadonlyArray<unknown>): (() => void) =>
  whenIdle(() => {
    for (const component of components) {
      if (hasPreload(component)) void component.preload();
    }
  });
