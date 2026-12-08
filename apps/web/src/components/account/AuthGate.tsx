import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import {
  type AuthGateChoice,
  choiceToRemember,
  readAuthGateChoice,
  resolveGateView,
  writeAuthGateChoice,
} from "@/lib/authGate.ts";
import { useCloudAccount } from "@/lib/cloudAccount.ts";

const STATUS_PATIENCE_MS = 4000;

const LazyGateScreen = lazy(() =>
  import("./AuthGateScreen.tsx").then((m) => ({ default: m.GateScreen })),
);

const GATE_BLANK = <div aria-busy className="h-dvh bg-chrome" />;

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
    <Suspense fallback={GATE_BLANK}>
      <LazyGateScreen onGuest={enterAsGuest} />
    </Suspense>
  );
}
