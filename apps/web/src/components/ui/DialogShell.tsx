import { Dialog } from "@base-ui/react/dialog";
import { DangerTriangle as DangerTriangleIcon, X as XIcon } from "@mynaui/icons-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ComponentProps, KeyboardEvent, ReactNode, Ref } from "react";
import { isSelectAllChord, selectsOwnText } from "@/lib/globalShortcuts.ts";
import { easeOut, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

type PopupProps = ComponentProps<typeof Dialog.Popup>;

const SELECT_ALL_REGION = "[data-dialog-select-all]";

// The browser's own select-all spans the whole page behind the modal. It stays native in text
// fields; elsewhere it selects the dialog's marked text region, or nothing.
const containSelectAll = (event: KeyboardEvent<HTMLDivElement>) => {
  if (!isSelectAllChord(event) || selectsOwnText(event.target)) return;
  event.preventDefault();
  const region = event.currentTarget.querySelector(SELECT_ALL_REGION);
  if (region !== null) window.getSelection()?.selectAllChildren(region);
};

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

export function DialogShell({
  open,
  onOpenChange,
  onExitComplete,
  initialFocus,
  finalFocus,
  onKeyDownCapture,
  popupRef,
  className,
  children,
}: DialogShellProps) {
  const software = isSoftwareRenderer();
  const still = useReducedMotion() === true || software;

  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <AnimatePresence {...(onExitComplete ? { onExitComplete } : {})}>
        {open && (
          <Dialog.Portal keepMounted>
            <Dialog.Backdrop
              render={
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.11, ease: easeOut } }}
                  exit={{ opacity: 0, transition: { duration: 0.075, ease: easeOut } }}
                />
              }
              className="scrim-backdrop fixed inset-0 z-50"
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
              className={cn(
                "fixed inset-x-0 z-50 mx-auto flex flex-col overflow-hidden rounded-dialog bg-dialog shadow-dialog outline-none",
                className,
              )}
            >
              {children}
            </Dialog.Popup>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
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

export function DialogCloseButton({ label = "Close" }: { readonly label?: string }) {
  return (
    <Dialog.Close
      aria-label={label}
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="group/close absolute top-[0.5625rem] right-2.5 z-10 size-[1.625rem]"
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
  return <div className={cn("flex flex-col pr-3.5 pl-5", className)}>{children}</div>;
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
    <div className="relative flex h-11 shrink-0 items-center justify-between gap-3 before:absolute before:top-0 before:right-1.5 before:left-0 before:h-px before:bg-dialog-line">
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
