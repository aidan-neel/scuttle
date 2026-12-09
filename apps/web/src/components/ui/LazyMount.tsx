import { isValidElement, type ReactNode, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button.tsx";
import { LazyChunkBoundary } from "./LazyChunkBoundary.tsx";
import { preloadWhenIdle } from "./preloadableLazy.ts";

/**
 * Renders lazily loaded children only once `when` first turns true, then keeps them mounted so
 * close animations and return focus still run. Keeps cold dialogs out of the boot bundle.
 * `onDismiss` closes the owner's open state: Escape while the chunk is still loading calls it,
 * so the dialog never pops open late, and so does Close on the failed-chunk notice. A preloadable
 * child loads its chunk once the browser is idle, so the first open renders without suspending.
 */
export function LazyMount({
  when,
  onDismiss,
  children,
}: {
  readonly when: boolean;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}) {
  const [mounted, setMounted] = useState(when);
  if (when && !mounted) setMounted(true);
  const component = isValidElement(children) ? children.type : null;

  useEffect(() => preloadWhenIdle(component), [component]);

  if (!mounted) return null;

  return (
    <LazyBoundary active={when} onDismiss={onDismiss}>
      {children}
    </LazyBoundary>
  );
}

/** The loading and failure handling of `LazyMount`, for owners that mount the chunk themselves. */
export function LazyBoundary({
  active,
  onDismiss,
  children,
}: {
  readonly active: boolean;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}) {
  return (
    <LazyChunkBoundary
      active={active}
      renderError={(retry) => <LazyChunkNotice onRetry={retry} onDismiss={onDismiss} />}
    >
      <Suspense fallback={active ? <DismissOnEscape onDismiss={onDismiss} /> : null}>
        {children}
      </Suspense>
    </LazyChunkBoundary>
  );
}

function DismissOnEscape({ onDismiss }: { readonly onDismiss: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onDismiss]);

  return null;
}

function LazyChunkNotice({
  onRetry,
  onDismiss,
}: {
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}) {
  return createPortal(
    <div
      role="alert"
      data-lazy-chunk-error=""
      className="fixed inset-x-0 bottom-6 z-50 mx-auto flex w-[min(26rem,calc(100%-2rem))] items-center gap-2 rounded-card bg-menu py-2 pr-2 pl-3 text-label text-fg shadow-menu transition-[opacity,translate] duration-150 ease-out-quint starting:translate-y-1 starting:opacity-0"
    >
      <DismissOnEscape onDismiss={onDismiss} />
      <span className="min-w-0 flex-1 text-fg-secondary">
        Couldn’t load this view. Check your connection and retry.
      </span>
      <Button size="sm" onClick={onRetry} autoFocus>
        Retry
      </Button>
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Close
      </Button>
    </div>,
    document.body,
  );
}
