import { Check as CheckIcon, Eye as EyeIcon, EyeOff as EyeOffIcon } from "@mynaui/icons-react";
import { PASSWORD_MIN_LENGTH } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useId,
} from "react";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { crossfade } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { passwordProgress } from "./authForm.ts";
import { useShake } from "./authMotion.ts";

const BOX = [
  "flex h-9 w-full items-center rounded-control bg-canvas [box-shadow:var(--shadow-raised)]",
  "transition-shadow duration-(--dur-hover) ease-hover",
  "has-[input:focus:not(:read-only)]:[box-shadow:inset_0_0_0_1px_var(--color-primary),var(--shadow-focus)]",
  "data-invalid:[box-shadow:inset_0_0_0_1px_var(--color-danger)]",
  "data-invalid:has-[input:focus]:[box-shadow:inset_0_0_0_1px_var(--color-danger),0_0_0_2px_color-mix(in_oklab,var(--color-danger)_30%,transparent)]",
].join(" ");

const INPUT =
  "h-full min-w-0 flex-1 bg-transparent px-2.5 text-body text-fg outline-none placeholder:text-fg-faint read-only:text-fg-secondary selection:bg-primary/30 selection:text-fg";

type AuthInputProps = Omit<ComponentProps<"input">, "ref"> & {
  readonly label: string;
  readonly error: string | null;
  readonly attempt: number;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly describedBy?: string;
  readonly trailing?: ReactNode;
  readonly below?: ReactNode;
};

export function AuthInput({
  label,
  error,
  attempt,
  inputRef,
  describedBy,
  trailing,
  below,
  ...input
}: AuthInputProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const [row, shake] = useShake<HTMLDivElement>();
  const invalid = error !== null;
  const nudge = useEffectEvent(() => {
    if (invalid) shake();
  });

  useEffect(() => {
    if (attempt > 0) nudge();
  }, [attempt]);

  const describers = [invalid ? errorId : undefined, describedBy].filter(Boolean).join(" ");

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-label text-fg-secondary">
        {label}
      </label>
      <div ref={row} data-invalid={invalid || undefined} className={BOX}>
        <input
          id={id}
          ref={inputRef}
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={describers === "" ? undefined : describers}
          className={INPUT}
          {...input}
        />
        {trailing}
      </div>
      <AnimatePresence initial={false}>
        {invalid && (
          <HeightReveal key="error">
            <div id={errorId} className="pt-2">
              <DialogAlert message={error} wrap />
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
      {below}
    </div>
  );
}

function RevealToggle({
  shown,
  onToggle,
}: {
  readonly shown: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      aria-label="Show password"
      aria-pressed={shown}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
      className="mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none transition-[color,background-color,box-shadow] duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus active:scale-[0.94]"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={shown ? "hide" : "show"}
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.7 }}
          transition={crossfade}
          className="grid place-items-center"
        >
          <Icon icon={shown ? EyeOffIcon : EyeIcon} className="size-[0.9375rem]" />
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

const RING = { cx: 7, cy: 7, r: 5, fill: "none", strokeWidth: 1.75 } as const;

function ProgressCircle({ fraction }: { readonly fraction: number }) {
  const arc = cn(
    "stroke-fg-muted transition-[stroke-dashoffset] duration-150 ease-out",
    fraction === 0 && "opacity-0",
  );

  return (
    <svg viewBox="0 0 14 14" className="size-3.5 -rotate-90">
      <circle {...RING} className="stroke-fg/14" />
      <circle
        {...RING}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray="1"
        strokeDashoffset={1 - fraction}
        className={arc}
      />
    </svg>
  );
}

function LengthRing({ fraction, met }: { readonly fraction: number; readonly met: boolean }) {
  return (
    <span aria-hidden className="relative grid size-3.5 shrink-0 place-items-center">
      <AnimatePresence initial={false} mode="popLayout">
        {met ? (
          <motion.span
            key="met"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={crossfade}
            className="grid size-3.5 place-items-center rounded-full bg-success/16 text-success"
          >
            <Icon icon={CheckIcon} strokeWidth={2.6} className="size-2.5" />
          </motion.span>
        ) : (
          <motion.span
            key="ring"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={crossfade}
            className="grid place-items-center"
          >
            <ProgressCircle fraction={fraction} />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

function PasswordRule({ id, password }: { readonly id: string; readonly password: string }) {
  const progress = passwordProgress(password);

  return (
    <p id={id} className="flex items-center gap-1.5 pt-2 text-meta">
      <LengthRing fraction={progress.fraction} met={progress.met} />
      <span
        className={cn(
          "transition-colors duration-200 ease-out",
          progress.met ? "text-fg-secondary" : "text-fg-muted",
        )}
      >
        At least {PASSWORD_MIN_LENGTH} characters
      </span>
      <span role="status" className="sr-only">
        {progress.met ? "Password is long enough." : ""}
      </span>
    </p>
  );
}

export function PasswordField({
  label = "Password",
  signUp,
  ruleId,
  revealed,
  onRevealedChange,
  ...input
}: Omit<
  AuthInputProps,
  "label" | "type" | "autoComplete" | "describedBy" | "trailing" | "below"
> & {
  readonly label?: string;
  readonly value: string;
  readonly signUp: boolean;
  readonly ruleId: string;
  readonly revealed: boolean;
  readonly onRevealedChange: (revealed: boolean) => void;
}) {
  const rule = (
    <AnimatePresence initial={false}>
      {signUp && (
        <HeightReveal key="rule">
          <PasswordRule id={ruleId} password={input.value} />
        </HeightReveal>
      )}
    </AnimatePresence>
  );

  return (
    <AuthInput
      label={label}
      type={revealed ? "text" : "password"}
      name="password"
      autoComplete={signUp ? "new-password" : "current-password"}
      {...(signUp ? { describedBy: ruleId } : {})}
      trailing={<RevealToggle shown={revealed} onToggle={() => onRevealedChange(!revealed)} />}
      below={rule}
      {...input}
    />
  );
}
