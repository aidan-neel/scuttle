import { Dialog } from "@base-ui/react/dialog";
import type { DesktopBackendMode, DesktopPlatform, DesktopRuntimeState } from "@scuttle/contracts";
import { type Ref, useEffect, useRef, useState } from "react";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils";

type Step =
  | { readonly kind: "choosing" }
  | { readonly kind: "applying"; readonly mode: DesktopBackendMode }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "done" };

const CHOOSING: Step = { kind: "choosing" };

/** Windows with WSL installed and no saved or forced backend choice yet. */
export const shouldAskForEnvironment = (
  platform: DesktopPlatform | null,
  state: DesktopRuntimeState | null,
): boolean =>
  platform === "win32" && state !== null && state.wslAvailable && !state.preferenceChosen;

export const initialDistro = (state: DesktopRuntimeState): string | null => {
  const preferred = state.preferredWslDistro;
  if (preferred !== null && state.availableDistros.some((d) => d.name === preferred)) {
    return preferred;
  }

  return (
    state.availableDistros.find((d) => d.isDefault)?.name ?? state.availableDistros[0]?.name ?? null
  );
};

function useRuntimeState(): DesktopRuntimeState | null {
  const [state, setState] = useState<DesktopRuntimeState | null>(null);
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge === null) return;
    let active = true;
    const unsubscribe = bridge.onRuntimeStateChange?.((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  return state;
}

function Choice({
  title,
  hint,
  description,
  busy,
  disabled,
  onChoose,
  buttonRef,
}: {
  readonly title: string;
  readonly hint?: string;
  readonly description: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      tabIndex={0}
      disabled={disabled}
      aria-busy={busy}
      onClick={onChoose}
      className={cn(
        "flex w-full flex-col gap-0.5 rounded-control border border-edge px-3.5 py-3 text-left outline-none",
        "transition-[background-color,border-color] duration-(--dur-hover) ease-hover",
        "hover:bg-(--wash) focus-visible:shadow-focus active:bg-(--wash-strong)",
        "disabled:pointer-events-none disabled:opacity-60",
      )}
    >
      <span className="flex items-center gap-2 text-body font-medium text-fg">
        {title}
        {hint !== undefined && <span className="text-label font-normal text-fg-muted">{hint}</span>}
        {busy && <DotSpinner variant="working" label={`Switching to ${title}`} />}
      </span>
      <span className="text-label text-fg-muted">{description}</span>
    </button>
  );
}

export function WindowsEnvironmentPrompt() {
  const bridge = getDesktopBridge();
  const state = useRuntimeState();
  const [step, setStep] = useState<Step>(CHOOSING);
  const [picked, setPicked] = useState<string | null>(null);
  const wslRef = useRef<HTMLButtonElement>(null);

  const asking = shouldAskForEnvironment(bridge?.info?.platform ?? null, state);
  const open = step.kind === "choosing" ? asking : step.kind !== "done";
  if (state === null || bridge === null) return null;

  const distro = picked ?? initialDistro(state);
  const applying = step.kind === "applying";

  const choose = async (mode: DesktopBackendMode) => {
    if (applying || !bridge.setRuntimePreference) return;
    setStep({ kind: "applying", mode });
    try {
      const updated = await bridge.setRuntimePreference({ mode, wslDistro: distro });
      setStep(
        updated.error === null ? { kind: "done" } : { kind: "failed", message: updated.error },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStep({ kind: "failed", message: message || "Scuttle could not switch environments." });
    }
  };

  const distroOptions = state.availableDistros.map((d) => ({
    value: d.name,
    label: d.isDefault ? `${d.name} (default)` : d.name,
  }));

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next && !applying) setStep({ kind: "done" });
      }}
      initialFocus={wslRef}
      className="top-[18vh] w-[min(27rem,calc(100vw-2rem))]"
    >
      <div className="flex flex-col gap-2 px-5 pt-5">
        <DialogTitle>Where should Scuttle run?</DialogTitle>
        <Dialog.Description className="text-label leading-5 text-fg-muted">
          Scuttle found WSL on this PC. Agents run commands, edit files, and use git in the
          environment you pick. You can change it later in Settings, under Backend.
        </Dialog.Description>
      </div>
      <div className="flex flex-col gap-2 px-5 pt-4">
        <Choice
          buttonRef={wslRef}
          title="WSL"
          hint="Recommended for Linux toolchains"
          description={distro === null ? "Linux in WSL." : `Linux in WSL, using ${distro}.`}
          busy={step.kind === "applying" && step.mode === "wsl"}
          disabled={applying || distro === null}
          onChoose={() => void choose("wsl")}
        />
        {distroOptions.length > 1 && distro !== null && (
          <div className="flex items-center justify-between gap-3 pl-3.5 text-label text-fg-muted">
            <span>WSL distribution</span>
            <Picker
              label="WSL distribution"
              value={distro}
              options={distroOptions}
              variant="field"
              disabled={applying}
              onValueChange={setPicked}
            />
          </div>
        )}
        <Choice
          title="Windows"
          description="Native Windows shell and tools."
          busy={step.kind === "applying" && step.mode === "local"}
          disabled={applying}
          onChoose={() => void choose("local")}
        />
      </div>
      <div className="min-h-5 px-5 pt-3 pb-4">
        {step.kind === "failed" && <DialogAlert message={step.message} wrap />}
      </div>
    </DialogShell>
  );
}
