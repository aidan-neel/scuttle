import type { LensCaptureSession, LensSubmitPayload } from "@scuttle/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useState } from "react";
import { LensCanvas } from "@/components/lens/LensCanvas.tsx";
import { getLensOverlayBridge } from "@/lib/desktopBridge.ts";

export const Route = createFileRoute("/lens")({
  component: LensOverlayPage,
});

function LensOverlayPage() {
  const [session, setSession] = useState<LensCaptureSession | null>(null);

  useLayoutEffect(() => {
    document.documentElement.dataset.lensOverlay = "true";

    return () => {
      delete document.documentElement.dataset.lensOverlay;
    };
  }, []);

  useEffect(() => {
    const bridge = getLensOverlayBridge();
    if (bridge === null) return;
    let active = true;
    const off = bridge.onSession((next) => {
      if (active) setSession(next);
    });
    void bridge
      .getSession()
      .then((next) => {
        if (active && next !== null) setSession(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      off();
    };
  }, []);

  if (session === null) return <div className="fixed inset-0 bg-transparent" />;

  const handleSubmit = async (payload: LensSubmitPayload) => {
    const bridge = getLensOverlayBridge();
    if (bridge === null) throw new Error("The Lens overlay bridge is unavailable.");
    await bridge.submit(payload);
  };

  return (
    <LensCanvas
      key={session.sessionId}
      session={session}
      onCancel={() => {
        void getLensOverlayBridge()
          ?.cancel()
          .catch(() => undefined);
      }}
      onSubmit={handleSubmit}
    />
  );
}
