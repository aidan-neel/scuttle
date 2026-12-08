import { MotionConfig, motion } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import { desktopChromeStyle } from "@/components/shell/desktopChromeVars.ts";
import {
  handleDesktopDragDoubleClick,
  useDesktopChrome,
  WindowControls,
} from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { SwapText } from "@/components/ui/SwapText.tsx";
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
import type { AuthMode } from "./authForm.ts";
import { gateEntrance } from "./authMotion.ts";

const STATUS_PATIENCE_MS = 4000;

const HEADING: Record<AuthMode, string> = {
  "sign-in": "Sign in to Scuttle",
  "sign-up": "Create your Scuttle account",
};

const CARD =
  "rounded-card bg-panel p-5 shadow-raised in-data-[appearance=light]:[box-shadow:inset_0_0_0_1px_var(--color-edge),0_1px_2px_rgb(0_0_0/4%),0_10px_28px_-14px_rgb(0_0_0/16%)]";

function GateColumn({ onGuest }: { readonly onGuest: () => void }) {
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [busy, setBusy] = useState(false);

  return (
    <main className="mx-auto w-full max-w-[23rem] px-4 pt-[max(3.5rem,calc(var(--desktop-mac-titlebar-height)+1rem),16vh)] pb-10">
      <div className="flex flex-col items-center text-center">
        <ScuttleLogo animated className="text-[1.375rem] text-fg" />
        <motion.div {...gateEntrance(1)} className="mt-5 flex flex-col items-center">
          <h1 className="font-display text-[1.375rem] leading-7 font-medium tracking-tight text-fg">
            <SwapText swapKey={mode}>{HEADING[mode]}</SwapText>
          </h1>
          <p className="mt-1.5 text-body text-pretty text-fg-muted">
            Sync your environments and settings across machines with a Scuttle Connect account.
          </p>
        </motion.div>
      </div>
      <motion.div {...gateEntrance(2)} className={`mt-6 ${CARD}`}>
        <AuthPanel autoFocus holdSuccess onModeChange={setMode} onBusyChange={setBusy} />
      </motion.div>
      <motion.div {...gateEntrance(3)} className="mt-3 space-y-1 text-center">
        <Button
          variant="ghost"
          size="lg"
          disabled={busy}
          className="h-9 w-full active:scale-[0.99]"
          onClick={onGuest}
        >
          Continue as guest
        </Button>
        <p className="text-label text-fg-muted">Everything stays local. You can sign in later.</p>
      </motion.div>
    </main>
  );
}

function GateScreen({ onGuest }: { readonly onGuest: () => void }) {
  const chrome = useDesktopChrome();

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <div
          style={desktopChromeStyle(chrome, chrome.windowState.insets)}
          className="relative flex h-dvh flex-col overflow-y-auto bg-chrome text-fg"
        >
          {chrome.isDesktop && (
            <div
              aria-hidden
              onDoubleClick={handleDesktopDragDoubleClick}
              className="desktop-drag absolute inset-x-0 top-0 z-20 h-[max(2.75rem,var(--desktop-mac-titlebar-height))]"
            />
          )}
          {chrome.showWindowControls && (
            <WindowControls maximized={chrome.windowState.maximized} edge="window" />
          )}
          <GateColumn onGuest={onGuest} />
        </div>
      </TooltipProvider>
    </MotionConfig>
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
