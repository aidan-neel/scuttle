import type { ScuttleVizSpec } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";

export const LazyScuttleVizCard = preloadableLazy(() =>
  import("@/components/viz/ScuttleVizCard.tsx").then((module) => module.ScuttleVizCard),
);

export const LazyThreadDesignPanel = preloadableLazy(() =>
  import("@/components/design/ThreadDesignPanel.tsx").then((module) => module.ThreadDesignPanel),
);

export const LazyFloatingSimulatorLayer = preloadableLazy(() =>
  import("@/components/device/FloatingSimulatorLayer.tsx").then(
    (module) => module.FloatingSimulatorLayer,
  ),
);

/** Loads a lazily bundled chunk, then reports it ready; nothing renders until its code is here. */
export function useChunkReady(preload: () => Promise<void>): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    void preload().then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [preload]);

  return ready;
}

/** A visualization card's renderers are only bundled and parsed by threads that show one. */
export function DeferredVizCard({
  spec,
  className,
}: {
  readonly spec: ScuttleVizSpec;
  readonly className?: string;
}) {
  return useChunkReady(LazyScuttleVizCard.preload) ? (
    <LazyScuttleVizCard spec={spec} {...(className === undefined ? {} : { className })} />
  ) : null;
}

/** The design canvas, bundled only for a thread that opens its design pane. */
export function DeferredThreadDesignPanel(props: Parameters<typeof LazyThreadDesignPanel>[0]) {
  return useChunkReady(LazyThreadDesignPanel.preload) ? <LazyThreadDesignPanel {...props} /> : null;
}

/** The popped-out simulator, bundled only for a thread that floats one. */
export function DeferredFloatingSimulatorLayer() {
  return useChunkReady(LazyFloatingSimulatorLayer.preload) ? <LazyFloatingSimulatorLayer /> : null;
}
