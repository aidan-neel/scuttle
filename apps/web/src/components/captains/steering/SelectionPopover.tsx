import { Popover } from "@base-ui/react/popover";
import { type KeyboardEvent, useState } from "react";
import { cn } from "@/lib/utils";

const ACTIONS = [
  { action: "quote", label: "Quote" },
  { action: "copy", label: "Copy" },
  { action: "fork", label: "Fork" },
  { action: "fork-summary", label: "Fork summary" },
  { action: "side-chat", label: "Side chat" },
] as const;

export type SelectionAction = (typeof ACTIONS)[number]["action"];

export interface SelectedPassage {
  readonly text: string;
  readonly anchor: Range;
}

/** A bare `Range` has no scroll parent to follow, so the popover would stay behind on scroll. */
const anchorTo = ({ anchor }: SelectedPassage) => {
  const container = anchor.commonAncestorContainer;
  const contextElement = container instanceof Element ? container : container.parentElement;
  return {
    getBoundingClientRect: () => anchor.getBoundingClientRect(),
    ...(contextElement !== null && { contextElement }),
  };
};

const KEY_STEPS: Partial<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

const moveBetweenActions = (event: KeyboardEvent<HTMLElement>) => {
  const step = KEY_STEPS[event.key];
  if (step === undefined) return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const at = buttons.findIndex((button) => button === event.target);
  event.preventDefault();
  buttons[(at + step + buttons.length) % buttons.length]?.focus();
};

export function SelectionPopover({
  passage,
  onAction,
  onDismiss,
}: {
  readonly passage: SelectedPassage | null;
  readonly onAction: (action: SelectionAction, text: string) => void;
  readonly onDismiss: () => void;
}) {
  // Keeps its place while it fades, after the passage is already gone.
  const [placed, setPlaced] = useState(() =>
    passage === null ? null : { passage, anchor: anchorTo(passage) },
  );
  if (passage !== null && passage !== placed?.passage) {
    setPlaced({ passage, anchor: anchorTo(passage) });
  }

  return (
    <Popover.Root
      open={passage !== null}
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={placed?.anchor ?? null}
          side="top"
          align="center"
          sideOffset={8}
          collisionPadding={8}
          positionMethod="fixed"
          className="z-50 outline-none data-anchor-hidden:invisible"
        >
          {/* Taking focus on open would clear the highlight the actions are about. */}
          <Popover.Popup
            role="toolbar"
            aria-label="Selection"
            initialFocus={false}
            finalFocus={false}
            onKeyDown={moveBetweenActions}
            onMouseDown={(event) => event.preventDefault()}
            className={cn(
              "flex h-8.5 items-center gap-px rounded-option border border-edge-strong bg-menu p-[0.1875rem] shadow-popover outline-none",
              "origin-(--transform-origin) animate-popover-in motion-reduce:animate-none data-ending-style:animate-popover-out",
            )}
          >
            {ACTIONS.map(({ action, label }) => (
              <button
                key={action}
                type="button"
                tabIndex={0}
                onClick={() => {
                  if (passage !== null) onAction(action, passage.text);
                }}
                className="h-full cursor-pointer rounded-[0.4375rem] px-[0.5625rem] text-button font-medium whitespace-nowrap text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover select-none hover:bg-(--wash-strong) hover:text-fg focus-visible:bg-(--wash-strong) focus-visible:text-fg focus-visible:shadow-focus"
              >
                {label}
              </button>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
