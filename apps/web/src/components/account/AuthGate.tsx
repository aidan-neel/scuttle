import { type ReactNode, useEffect, useState } from "react";
import { desktopChromeStyle } from "@/components/shell/desktopChromeVars.ts";
import {
  handleDesktopDragDoubleClick,
  useDesktopChrome,
  WindowControls,
} from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { TooltipProvider } from "@/components/ui/Tooltip.tsx";
import {
  type AuthGateChoice,
  choiceToRemember,
  readAuthGateChoice,
  resolveGateView,
  writeAuthGateChoice,
} from "@/lib/authGate.ts";
import { useCloudAccount } from "@/lib/cloudAccount.ts";
import { AuthPanel } from "./AuthPanel.tsx";

const STATUS_PATIENCE_MS = 4000;

function GateScreen({ onGuest }: { readonly onGuest: () => void }) {
  const chrome = useDesktopChrome();

  return (
    <TooltipProvider>
      <div
        style={desktopChromeStyle(chrome, chrome.windowState.insets)}
        className="relative flex h-dvh flex-col overflow-y-auto bg-chrome text-fg"
      >
        {chrome.isDesktop && (
          <div
            aria-hidden
            onDoubleClick={handleDesktopDragDoubleClick}
            className="desktop-drag absolute inset-x-0 top-0 z-20 h-[max(2.75rem,calc(var(--desktop-mac-top-inset)+1rem))]"
          />
        )}
        {chrome.showWindowControls && <WindowControls maximized={chrome.windowState.maximized} />}
        <main className="m-auto w-full max-w-[23rem] px-4 pt-[max(3.5rem,calc(var(--desktop-mac-top-inset)+2.5rem))] pb-10">
          <div className="flex flex-col items-center text-center">
            <ScuttleLogo animated className="text-[1.375rem] text-fg" />
            <h1 className="mt-5 font-display text-[1.375rem] leading-7 font-medium tracking-tight text-fg">
              Sign in to Scuttle
            </h1>
            <p className="mt-1.5 text-body text-pretty text-fg-muted">
              Sync your environments and settings across machines with a Scuttle Cloud account.
            </p>
          </div>
          <div className="mt-6 rounded-card bg-panel p-5 shadow-raised">
            <AuthPanel autoFocus />
          </div>
          <div className="mt-4 space-y-1.5 text-center">
            <Button variant="outline" size="lg" className="w-full" onClick={onGuest}>
              Continue as guest
            </Button>
            <p className="text-label text-fg-muted">
              Everything stays local. You can sign in later.
            </p>
          </div>
        </main>
      </div>
    </TooltipProvider>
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
  if (view === "wait") return <div aria-busy className="h-dvh bg-chrome" />;

  return <GateScreen onGuest={enterAsGuest} />;
}
