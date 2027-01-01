import { Dialog } from "@base-ui/react/dialog";
import { DangerTriangle as DangerTriangleIcon, X as XIcon } from "@mynaui/icons-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import type { ComponentProps, ReactNode, Ref } from "react";
import { containSelectAll } from "@/lib/globalShortcuts.ts";
import { easeOut, spring } from "@/lib/motion.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

type PopupProps = ComponentProps<typeof Dialog.Popup>;

interface DialogShellProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onExitComplete?: () => void;
  readonly initialFocus?: PopupProps["initialFocus"];
  readonly finalFocus?: PopupProps["finalFocus"];
  readonly onKeyDownCapture?: PopupProps["onKeyDownCapture"];
  readonly popupRef?: Ref<HTMLDivElement>;
  readonly className: string;
  readonly children: ReactNode;
}

export function DialogShell({ open, onOpenChange, onExitComplete, ...layers }: DialogShellProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <AnimatePresence {...(onExitComplete ? { onExitComplete } : {})}>
        {open && <DialogLayers {...layers} />}
      </AnimatePresence>
    </Dialog.Root>
  );
}

/** A closing dialog stops taking pointer events, so a click during its exit reaches the page. */
function DialogLayers({
  initialFocus,
  finalFocus,
  onKeyDownCapture,
  popupRef,
  className,
  children,
}: Omit<DialogShellProps, "open" | "onOpenChange" | "onExitComplete">) {
  const software = useSoftwareRenderer();
  const still = useReducedMotion() === true || software;
  const exiting = !useIsPresent();
  const pointerEvents = exiting ? "none" : undefined;

  return (
    <Dialog.Portal keepMounted>
      <Dialog.Backdrop
        render={
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.11, ease: easeOut } }}
            exit={{ opacity: 0, transition: { duration: 0.075, ease: easeOut } }}
          />
        }
        style={{ pointerEvents }}
        className="scrim-backdrop fixed inset-0 z-50 backdrop-blur-xs"
      />
      <Dialog.Popup
        ref={popupRef}
        initialFocus={initialFocus}
        finalFocus={finalFocus}
        onKeyDownCapture={onKeyDownCapture}
        onKeyDown={containSelectAll}
        render={
          <motion.div
            initial={still ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.985 }}
            animate={
              still
                ? { opacity: 1, transition: { duration: 0.08, ease: easeOut } }
                : { opacity: 1, y: 0, scale: 1, transition: spring.snappy }
            }
            exit={
              still
                ? { opacity: 0, transition: { duration: 0.075 } }
                : { opacity: 0, y: 3, scale: 0.99, transition: { duration: 0.075 } }
            }
          />
        }
        style={{ pointerEvents }}
        className={cn(
          "fixed inset-x-0 z-50 mx-auto flex flex-col overflow-hidden rounded-dialog bg-dialog shadow-dialog outline-none",
          className,
        )}
      >
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

export function DialogTitle({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Dialog.Title
      className={cn("font-display text-title font-medium tracking-[-0.01em] text-fg", className)}
    >
      {children}
    </Dialog.Title>
  );
}

export function DialogCloseButton({
  label = "Close",
  className,
}: {
  readonly label?: string;
  readonly className?: string;
}) {
  return (
    <Dialog.Close
      aria-label={label}
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(
            "group/close absolute top-[0.5625rem] right-2.5 z-10 size-[1.625rem]",
            className,
          )}
        />
      }
    >
      <Icon
        icon={XIcon}
        className="size-[0.9375rem] text-fg-muted transition-colors duration-(--dur-hover) group-hover/close:text-fg"
      />
    </Dialog.Close>
  );
}

export function DialogBody({ children }: { readonly children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>;
}

export function DialogSettings({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return <div className={cn("flex flex-col pr-4 pl-5", className)}>{children}</div>;
}

export function DialogSettingRow({
  label,
  dirty = false,
  children,
}: {
  readonly label: string;
  readonly dirty?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="relative flex h-11 shrink-0 items-center justify-between gap-3 before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-dialog-line">
      <span className="flex shrink-0 items-center gap-2 text-label text-fg-muted">
        {label}
        {dirty && (
          <>
            <span aria-hidden className="size-[0.3125rem] rounded-full bg-input" />
            <span className="sr-only">(changed)</span>
          </>
        )}
      </span>
      <div className="flex min-w-0 justify-end">{children}</div>
    </div>
  );
}

export function DialogFooter({ children }: { readonly children: ReactNode }) {
  return (
    <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-dialog-line pr-4 pl-5">
      {children}
    </footer>
  );
}

export function DialogAlert({
  message,
  wrap = false,
}: {
  readonly message: string;
  readonly wrap?: boolean;
}) {
  return (
    <p
      role="alert"
      className={cn(
        "flex min-w-0 gap-1.5 text-label text-danger",
        wrap ? "items-start" : "items-center",
      )}
    >
      <span className="grid h-lh shrink-0 place-items-center">
        <Icon icon={DangerTriangleIcon} className="size-[0.9375rem]" />
      </span>
      <span className={wrap ? "min-w-0 text-pretty break-words" : "truncate"}>{message}</span>
    </p>
  );
}
