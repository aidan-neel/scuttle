import { type ReactNode, Suspense, useEffect, useState } from "react";
import { DesktopDragStrip } from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { LazyChunkBoundary } from "@/components/ui/LazyChunkBoundary.tsx";
import {
  type AuthGateChoice,
  choiceToRemember,
  readAuthGateChoice,
  resolveGateView,
  writeAuthGateChoice,
} from "@/lib/authGate.ts";
import { useCloudAccount } from "@/lib/cloudAccount.ts";
import { retryableLazy } from "@/lib/retryableLazy.ts";

const STATUS_PATIENCE_MS = 4000;

const LazyGateScreen = retryableLazy(() =>
  import("./AuthGateScreen.tsx").then((m) => m.GateScreen),
);

const GATE_BLANK = (
  <div aria-busy className="relative h-dvh bg-chrome">
    <DesktopDragStrip />
  </div>
);

function GateLoadFailed({
  onRetry,
  onGuest,
}: {
  readonly onRetry: () => void;
  readonly onGuest: () => void;
}) {
  return (
    <div
      role="alert"
      className="relative flex h-dvh flex-col items-center justify-center gap-3 bg-chrome text-fg"
    >
      <DesktopDragStrip />
      <p className="text-body text-fg-secondary">Couldn’t load the sign-in screen.</p>
      <div className="flex gap-2">
        <Button onClick={onRetry} autoFocus>
          Retry
        </Button>
        <Button variant="ghost" onClick={onGuest}>
          Continue as guest
        </Button>
      </div>
    </div>
  );
}

export function AuthGate({ children }: { readonly children: ReactNode }) {
  const load = useCloudAccount();
  const [choice, setChoice] = useState<AuthGateChoice | null>(readAuthGateChoice);
  const [patienceSpent, setPatienceSpent] = useState(false);
  const [entered, setEntered] = useState(false);
  const view = entered ? "app" : resolveGateView({ choice, load, patienceSpent });
  const remember = choiceToRemember(choice, load);
  if (view === "app" && !entered) setEntered(true);

  useEffect(() => {
    if (remember !== null) writeAuthGateChoice(remember);
  }, [remember]);

  useEffect(() => {
    if (view !== "wait") return;
    const timer = setTimeout(() => setPatienceSpent(true), STATUS_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [view]);

  const enterAsGuest = () => {
    writeAuthGateChoice("guest");
    setChoice("guest");
  };

  if (view === "app") return children;
  if (view === "wait") return GATE_BLANK;

  return (
    <LazyChunkBoundary
      active
      renderError={(retry) => <GateLoadFailed onRetry={retry} onGuest={enterAsGuest} />}
    >
      <Suspense fallback={GATE_BLANK}>
        <LazyGateScreen onGuest={enterAsGuest} />
      </Suspense>
    </LazyChunkBoundary>
  );
}
