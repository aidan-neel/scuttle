import { type ReactNode, Suspense, useState } from "react";

/**
 * Renders lazily loaded children only once `when` first turns true, then keeps them mounted so
 * close animations and return focus still run. Keeps cold dialogs out of the boot bundle.
 */
export function LazyMount({
  when,
  fallback = null,
  children,
}: {
  readonly when: boolean;
  readonly fallback?: ReactNode;
  readonly children: ReactNode;
}) {
  const [mounted, setMounted] = useState(when);
  if (when && !mounted) setMounted(true);
  if (!mounted) return null;

  return <Suspense fallback={fallback}>{children}</Suspense>;
}
