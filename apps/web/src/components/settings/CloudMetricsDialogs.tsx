import { Dialog } from "@base-ui/react/dialog";
import { Check as CheckIcon, X as XIcon } from "@mynaui/icons-react";
import { useRef } from "react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogBody,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import privacyPolicyFile from "../../../../../PRIVACY.md?raw";

const privacyPolicy = privacyPolicyFile.replace(/^# .*\n+/, "");

const SENT = [
  "What happened, such as app started or turn completed",
  "A random install id, made on this machine and replaced every 30 days",
  "Provider, model, token counts, turn duration, and estimated cost",
  "App version, operating system, and whether it is the desktop app",
  "When signed in, a keyed hash of your account id, never your name, email, or GitHub handle",
] as const;

const NEVER_SENT = [
  "Prompts, replies, thinking, or tool output",
  "File names, paths, contents, or repository names",
  "Your name, GitHub handle, email, or raw account id",
  "API keys, tokens, or any other secret",
] as const;

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

function FactList({
  title,
  items,
  icon,
  tone,
}: {
  readonly title: string;
  readonly items: ReadonlyArray<string>;
  readonly icon: UiIcon;
  readonly tone: string;
}) {
  return (
    <section className="min-w-0 rounded-control bg-fg/[0.03] p-3.5 shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <h3 className="text-label font-medium text-fg">{title}</h3>
      <ul className="mt-2.5 space-y-2">
        {items.map((item) => (
          <li key={item} className="flex gap-2 text-label leading-5 text-fg-secondary">
            <span
              aria-hidden
              className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full", tone)}
            >
              <Icon icon={icon} strokeWidth={2.4} className="size-2.5" />
            </span>
            <span className="min-w-0">{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DoneFooter() {
  return (
    <DialogFooter>
      <div className="flex-1" />
      <Dialog.Close render={<Button type="button" variant="secondary" size="dialog" />}>
        Done
      </Dialog.Close>
    </DialogFooter>
  );
}

export function WhatsCollectedDialog({ open, onOpenChange }: DialogProps) {
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      className="top-[max(1rem,10vh)] max-h-[calc(100dvh-2rem)] w-[min(38rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <div className="space-y-1 px-5 pt-4 pr-12 pb-4">
        <DialogTitle>What usage metrics include</DialogTitle>
        <Dialog.Description className="text-label leading-5 text-fg-muted">
          Usage events that show which providers and models people use and how Scuttle performs.
          They never include prompts, code, or secrets, and you can turn them off any time.
        </Dialog.Description>
      </div>
      <DialogBody>
        <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
          <FactList title="Sent" items={SENT} icon={CheckIcon} tone="bg-success/14 text-success" />
          <FactList
            title="Never sent"
            items={NEVER_SENT}
            icon={XIcon}
            tone="bg-danger/12 text-danger"
          />
        </div>
      </DialogBody>
      <DoneFooter />
    </DialogShell>
  );
}

export function PrivacyPolicyDialog({ open, onOpenChange }: DialogProps) {
  const bodyRef = useRef<HTMLDivElement>(null);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      initialFocus={bodyRef}
      className="top-[max(1rem,8vh)] h-[min(40rem,calc(100dvh-2rem))] w-[min(42rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton />
      <div className="border-b border-dialog-line px-5 pt-4 pr-12 pb-3.5">
        <DialogTitle>Privacy policy</DialogTitle>
        <Dialog.Description className="sr-only">
          How Scuttle and Scuttle Connect handle your data.
        </Dialog.Description>
      </div>
      <div
        ref={bodyRef}
        tabIndex={0}
        aria-label="Privacy policy text"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 outline-none focus-visible:shadow-[inset_var(--shadow-focus)] [&_:not(pre)>code]:whitespace-nowrap"
      >
        <MarkdownView content={privacyPolicy} softWrapped />
      </div>
      <DoneFooter />
    </DialogShell>
  );
}
