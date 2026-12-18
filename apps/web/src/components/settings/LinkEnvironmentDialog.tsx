import { Dialog } from "@base-ui/react/dialog";
import { Check as CheckIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import {
  cloudInstallCommand,
  type LinkedEnvironment,
  normalizePairingCode,
} from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { useShake } from "@/components/account/authMotion.ts";
import {
  DialogAlert,
  DialogBody,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { cn } from "@/lib/utils";
import { getCloudApi } from "./cloudClient.ts";
import { formatPairingInput } from "./cloudFormat.ts";
import { DialogSubmitFooter, type SubmitPhase } from "./DialogSubmitFooter.tsx";

const LINKED_HOLD_MS = 900;

const INVALID_CODE = "Enter the 8-character code scuttle pair printed, like K7QD-3MXH.";

type InstallMode = "install" | "installed";

const INSTALL_MODES = [
  { value: "install", label: "Install and pair" },
  { value: "installed", label: "Already installed" },
] as const;

type LinkPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "linking" }
  | { readonly kind: "linked"; readonly environment: LinkedEnvironment };

const SUBMIT_PHASE = { idle: "idle", linking: "working", linked: "done" } as const satisfies Record<
  LinkPhase["kind"],
  SubmitPhase
>;

function Step({
  number,
  title,
  aside,
  last = false,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly aside?: ReactNode;
  readonly last?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section className="relative grid grid-cols-[1.375rem_minmax(0,1fr)] gap-x-3">
      <span aria-hidden className="relative z-10 flex h-7 items-center">
        <span className="grid size-[1.375rem] place-items-center rounded-full bg-fg/[0.07] text-meta font-medium text-fg-secondary tabular-nums shadow-[inset_0_0_0_1px_var(--color-edge)]">
          {number}
        </span>
      </span>
      {!last && (
        <span aria-hidden className="absolute top-7 bottom-1 left-[0.65625rem] w-px bg-line" />
      )}
      <div className={cn("min-w-0", !last && "pb-6")}>
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h3 className="text-label font-medium text-fg">
            <span className="sr-only">Step {number}: </span>
            {title}
          </h3>
          {aside}
        </div>
        <div className="mt-2.5">{children}</div>
      </div>
    </section>
  );
}

function CommandBlock({ command }: { readonly command: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-control bg-canvas py-1.5 pr-3 pl-3 shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <span aria-hidden className="shrink-0 font-mono text-label text-fg-faint select-none">
        $
      </span>
      <code
        tabIndex={0}
        aria-label="Install command"
        className="min-w-0 flex-1 overflow-x-auto rounded-[0.25rem] pt-1 pb-1.5 font-mono [scrollbar-color:var(--color-edge-strong)_transparent] [scrollbar-width:thin] text-label whitespace-nowrap text-fg outline-none select-all focus-visible:shadow-focus"
      >
        {command}
      </code>
      <CopyCodeButton code={command} />
    </div>
  );
}

function InstallStep({
  mode,
  command,
  onModeChange,
}: {
  readonly mode: InstallMode;
  readonly command: string;
  readonly onModeChange: (mode: InstallMode) => void;
}) {
  const aside = (
    <SegmentedControl
      label="Is Scuttle installed on the remote machine?"
      value={mode}
      options={INSTALL_MODES}
      onValueChange={onModeChange}
    />
  );

  return (
    <Step number={1} title="On your remote machine" aside={aside}>
      <CommandBlock command={command} />
      <p className="mt-2 text-meta text-fg-muted">
        {mode === "install"
          ? "Installs the scuttle CLI, then prints an 8-character pairing code."
          : "Prints an 8-character pairing code and waits for you to link it."}
      </p>
    </Step>
  );
}

function PairingStep({
  inputRef,
  code,
  error,
  linking,
  linkedName,
  attempt,
  onCodeChange,
}: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly code: string;
  readonly error: string | null;
  readonly linking: boolean;
  readonly linkedName: string | null;
  readonly attempt: number;
  readonly onCodeChange: (code: string) => void;
}) {
  const [box, shake] = useShake<HTMLDivElement>();
  const errorId = useId();
  const nudge = useEffectEvent(() => {
    if (error !== null) shake();
  });

  useEffect(() => {
    if (attempt > 0) nudge();
  }, [attempt]);

  return (
    <Step number={2} title="Enter the pairing code" last>
      <div
        ref={box}
        data-invalid={error !== null || undefined}
        className="rounded-control bg-canvas shadow-raised transition-shadow duration-(--dur-hover) ease-hover has-[input:focus]:shadow-[inset_0_0_0_1px_var(--color-primary),var(--shadow-focus)] data-invalid:shadow-[inset_0_0_0_1px_var(--color-danger)]"
      >
        <input
          ref={inputRef}
          value={code}
          aria-label="Pairing code"
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          readOnly={linking || linkedName !== null}
          onChange={(event) => onCodeChange(formatPairingInput(event.target.value))}
          placeholder="XXXX-XXXX"
          spellCheck={false}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          className="h-11 w-full bg-transparent px-3 text-center font-mono text-[1.125rem] tracking-[0.22em] text-fg uppercase outline-none placeholder:tracking-[0.22em] placeholder:text-fg-faint"
        />
      </div>
      <AnimatePresence initial={false}>
        {error !== null && (
          <HeightReveal key="error">
            <div id={errorId} className="pt-2">
              <DialogAlert message={error} wrap />
            </div>
          </HeightReveal>
        )}
        {linking && (
          <HeightReveal key="approving">
            <p role="status" className="pt-2 text-label text-fg-muted">
              Checking the code with Scuttle Connect…
            </p>
          </HeightReveal>
        )}
        {linkedName !== null && (
          <HeightReveal key="linked">
            <p role="status" className="flex items-center gap-1.5 pt-2 text-label text-success">
              <Icon icon={CheckIcon} strokeWidth={2.4} className="size-3.5" />
              Linked {linkedName}. Keep the remote terminal open until pairing finishes.
            </p>
          </HeightReveal>
        )}
      </AnimatePresence>
    </Step>
  );
}

export function LinkEnvironmentDialog({
  open,
  onOpenChange,
  cloudUrl,
  onLinked,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly cloudUrl: string;
  readonly onLinked: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<InstallMode>("install");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<LinkPhase>({ kind: "idle" });
  const [attempt, setAttempt] = useState(0);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const command = mode === "install" ? cloudInstallCommand(cloudUrl) : "scuttle pair";

  const requestOpenChange = (next: boolean) => {
    if (!next && phase.kind === "linking") return;
    onOpenChange(next);
  };

  const link = async () => {
    if (phase.kind !== "idle") return;
    const pairingCode = normalizePairingCode(code);
    if (pairingCode === null) {
      setError(INVALID_CODE);
      setAttempt((count) => count + 1);
      inputRef.current?.focus();
      return;
    }

    setError(null);
    setPhase({ kind: "linking" });
    try {
      const api = await getCloudApi();
      const { environment } = await api.approvePairing({ code: pairingCode });
      setPhase({ kind: "linked", environment });
      onLinked();
      closeTimer.current = setTimeout(() => onOpenChange(false), LINKED_HOLD_MS);
    } catch (cause) {
      setError(describeApiError(cause, "Could not link the machine."));
      setPhase({ kind: "idle" });
      setAttempt((count) => count + 1);
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={requestOpenChange}
      initialFocus={inputRef}
      onExitComplete={() => {
        if (closeTimer.current !== null) clearTimeout(closeTimer.current);
        closeTimer.current = null;
        setMode("install");
        setCode("");
        setError(null);
        setPhase({ kind: "idle" });
      }}
      className="top-[max(1rem,10vh)] max-h-[calc(100dvh-2rem)] w-[min(31rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void link();
        }}
      >
        <DialogBody>
          <div className="space-y-1 px-5 pt-4 pr-12 pb-5">
            <DialogTitle>Link an environment</DialogTitle>
            <Dialog.Description className="text-label leading-5 text-fg-muted">
              Run Scuttle on the remote machine, then enter the code it prints.
            </Dialog.Description>
          </div>
          <div className="px-5 pb-5">
            <InstallStep mode={mode} command={command} onModeChange={setMode} />
            <PairingStep
              inputRef={inputRef}
              code={code}
              error={error}
              linking={phase.kind === "linking"}
              linkedName={phase.kind === "linked" ? phase.environment.name : null}
              attempt={attempt}
              onCodeChange={(next) => {
                setCode(next);
                setError(null);
              }}
            />
          </div>
        </DialogBody>
        <DialogSubmitFooter
          phase={SUBMIT_PHASE[phase.kind]}
          label="Link machine"
          workingLabel="Linking"
          doneLabel="Linked"
          disabled={code.length === 0}
          onCancel={() => requestOpenChange(false)}
        />
      </form>
    </DialogShell>
  );
}
