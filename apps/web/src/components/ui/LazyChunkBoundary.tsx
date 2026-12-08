import { Component, type ReactNode } from "react";
import { retryFailedLazyImports } from "@/lib/retryableLazy.ts";

interface LazyChunkBoundaryProps {
  readonly active: boolean;
  readonly renderError: (retry: () => void) => ReactNode;
  readonly children: ReactNode;
}

interface LazyChunkBoundaryState {
  readonly failed: boolean;
  readonly wasActive: boolean;
}

/**
 * Keeps a failed lazy chunk (offline, 503, stale hash after an upgrade) local to the subtree that
 * asked for it. Reopening (`active` turning true again) or `retry` loads the chunk afresh.
 */
export class LazyChunkBoundary extends Component<LazyChunkBoundaryProps, LazyChunkBoundaryState> {
  override state: LazyChunkBoundaryState = { failed: false, wasActive: this.props.active };

  static getDerivedStateFromError(): Partial<LazyChunkBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: LazyChunkBoundaryProps,
    state: LazyChunkBoundaryState,
  ): Partial<LazyChunkBoundaryState> | null {
    if (props.active === state.wasActive) return null;

    return { wasActive: props.active, failed: props.active ? false : state.failed };
  }

  override componentDidCatch() {
    retryFailedLazyImports();
  }

  retry = () => {
    this.setState({ failed: false });
  };

  override render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.active) return null;

    return this.props.renderError(this.retry);
  }
}
