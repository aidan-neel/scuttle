import { Dialog } from "@base-ui/react/dialog";
import { Check as CheckIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { maxCompactAtTokens } from "@scuttle/contracts";
import { type RefObject, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { formatTokens, parseCompactAtInput } from "./contextUsage.ts";

interface CompactAtDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly currentTokens: number;
  readonly defaultTokens: number;
  readonly windowTokens: number;
  readonly hasThreadOverride: boolean;
  readonly supportsThreadScope: boolean;
  readonly onSaveThread: (tokens: number | null) => Promise<void> | void;
  readonly onSaveDefault: (tokens: number) => Promise<void> | void;
  readonly onSaved?: (() => void) | undefined;
}

/** Cannot be dismissed while a save runs or its confirmation shows. */
export function CompactAtDialog({ open, onOpenChange, onSaved, ...props }: CompactAtDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const lockedRef = useRef(false);

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next && lockedRef.current) return;
        onOpenChange(next);
      }}
      initialFocus={inputRef}
      className="top-[20vh] w-[min(27rem,calc(100vw-2rem))]"
    >
      <CompactAtForm
        {...props}
        inputRef={inputRef}
        onLockChange={(locked) => {
          lockedRef.current = locked;
        }}
        onClose={(saved) => {
          lockedRef.current = false;
          onOpenChange(false);
          if (saved) onSaved?.();
        }}
      />
    </DialogShell>
  );
}

type CompactAtAction = "save" | "default" | "reset";

type SaveState =
  | { readonly kind: "editing"; readonly error: string | null }
  | { readonly kind: "saving" | "saved"; readonly action: CompactAtAction };

const EDITING: SaveState = { kind: "editing", error: null };
const SAVED_CONFIRM_MS = 800;
const INVALID_INPUT = "Enter a token count, such as 160,000, 160k or 80%.";

const formatExactTokens = (tokens: number) => Math.round(tokens).toLocaleString("en-US");

function CompactAtForm({
  inputRef,
  currentTokens,
  defaultTokens,
  windowTokens,
  hasThreadOverride,
  supportsThreadScope,
  onSaveThread,
  onSaveDefault,
  onLockChange,
  onClose,
}: Omit<CompactAtDialogProps, "open" | "onOpenChange" | "onSaved"> & {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onLockChange: (locked: boolean) => void;
  readonly onClose: (saved: boolean) => void;
}) {
  const inputId = useId();
  const [draft, setDraft] = useState(() => formatExactTokens(currentTokens));
  const [state, setState] = useState<SaveState>(EDITING);
  const finish = useEffectEvent(() => onClose(true));

  useEffect(() => {
    if (state.kind !== "saved") return;
    const timer = window.setTimeout(finish, SAVED_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [state.kind]);

  const tokens = parseCompactAtInput(draft, windowTokens);
  const locked = state.kind !== "editing";
  const error = state.kind === "editing" ? state.error : null;
  const canReset = hasThreadOverride || (tokens !== null && tokens !== defaultTokens);

  const run = async (action: CompactAtAction, save: () => Promise<void> | void) => {
    if (locked) return;
    setState({ kind: "saving", action });
    onLockChange(true);
    try {
      await save();
      setState({ kind: "saved", action });
    } catch (cause) {
      setState({
        kind: "editing",
        error: describeApiError(cause, "Could not change where this compacts."),
      });
      onLockChange(false);
    }
  };

  const save = () => {
    if (tokens === null) {
      setState({ kind: "editing", error: INVALID_INPUT });
      return;
    }
    void run("save", () =>
      supportsThreadScope
        ? onSaveThread(tokens === defaultTokens ? null : tokens)
        : onSaveDefault(tokens),
    );
  };

  const reset = () =>
    void run("reset", () =>
      supportsThreadScope ? onSaveThread(null) : onSaveDefault(defaultTokens),
    );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      className="p-5"
    >
      <DialogCloseButton />
      <DialogTitle className="pr-7">
        {supportsThreadScope ? "Compact this thread at" : "Compact at"}
      </DialogTitle>
      <Dialog.Description className="sr-only">
        {supportsThreadScope
          ? "Applies to this thread only."
          : "Applies to threads using this context window."}
      </Dialog.Description>

      <div className="mt-4 flex h-11 items-center gap-3 rounded-row bg-fg/6 pr-3.5 transition-colors duration-(--dur-hover) focus-within:bg-fg/10">
        <label htmlFor={inputId} className="sr-only">
          Tokens
        </label>
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          readOnly={locked}
          onChange={(event) => {
            setDraft(event.target.value);
            setState(EDITING);
          }}
          onFocus={(event) => event.currentTarget.select()}
          placeholder={formatExactTokens(defaultTokens)}
          aria-invalid={error !== null}
          className="h-full min-w-0 flex-1 bg-transparent pl-3.5 text-[1rem] font-medium text-fg tabular-nums outline-none placeholder:text-fg-faint"
        />
        <span className="shrink-0 text-label text-fg-muted tabular-nums">
          {tokens === null
            ? "tokens"
            : `${Math.round((tokens / windowTokens) * 100)}% of ${formatTokens(windowTokens)}`}
        </span>
      </div>

      {error === null ? (
        <p className="mt-2 text-label text-fg-muted tabular-nums">
          Default {formatExactTokens(defaultTokens)}, up to{" "}
          {formatExactTokens(maxCompactAtTokens(windowTokens))}
        </p>
      ) : (
        <div className="mt-2">
          <DialogAlert message={error} />
        </div>
      )}

      <div className="mt-6 flex items-center gap-1.5">
        <ActionButton
          action="reset"
          state={state}
          label="Reset"
          variant="ghost"
          disabled={!canReset}
          onClick={reset}
          className="-ml-3 mr-auto"
        />
        {supportsThreadScope && (
          <ActionButton
            action="default"
            state={state}
            label="Save as default"
            variant="quiet"
            disabled={tokens === null}
            onClick={() => {
              if (tokens !== null) void run("default", () => onSaveDefault(tokens));
            }}
          />
        )}
        <ActionButton
          action="save"
          state={state}
          label="Save"
          variant="primary"
          disabled={tokens === null}
          className="px-3.5"
        />
      </div>
    </form>
  );
}

const SAVED_LABEL: Record<CompactAtAction, string> = {
  save: "Saved",
  default: "Saved as default",
  reset: "Reset",
};

/** Without `onClick` it submits the form. The pressed button carries the spinner, then the check. */
function ActionButton({
  action,
  state,
  label,
  variant,
  disabled,
  onClick,
  className,
}: {
  readonly action: CompactAtAction;
  readonly state: SaveState;
  readonly label: string;
  readonly variant: "primary" | "quiet" | "ghost";
  readonly disabled: boolean;
  readonly onClick?: () => void;
  readonly className?: string;
}) {
  const phase = state.kind !== "editing" && state.action === action ? state.kind : null;
  const saved = phase === "saved";

  return (
    <Button
      type={onClick === undefined ? "submit" : "button"}
      variant={variant}
      size="dialog"
      disabled={!saved && (disabled || state.kind !== "editing")}
      onClick={onClick}
      className={cn(className, saved && "pointer-events-none")}
    >
      {phase === "saving" && <DotSpinner variant="working" label="Saving" />}
      {saved && <Icon icon={CheckIcon} className="motion-safe:animate-check-pop" />}
      {saved ? SAVED_LABEL[action] : label}
    </Button>
  );
}
