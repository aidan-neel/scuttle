import { Popover } from "@base-ui/react/popover";
import { type KeyboardEvent, type ReactNode, useDeferredValue, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MorphHeight, settleMorphedContent } from "@/components/ui/MorphHeight.tsx";
import { pillTriggerClass } from "@/components/ui/Picker.tsx";
import { ComposerEditorContext, useComposerReturnFocus } from "@/lib/composerFocus.ts";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";
import { cn } from "@/lib/utils";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { TRAY_YIELDS_FIRST } from "./ComposerContextBar.tsx";
import {
  isNewWorktreeChord,
  type LocationTab,
  newWorktreeShortcut,
} from "./locationSwitcherModel.ts";
import { FilterField, LocationTabs, NewWorktreeFooter } from "./LocationSwitcherParts.tsx";

// The positioner keeps zero height and the popup hangs from its bottom edge, so a popup that opens
// upward grows and shrinks from the top without waiting for the positioner to recompute `top`.
// A popup hanging upward can't flip below its trigger, and its `origin-bottom-left` assumes the
// start-aligned top side, so collision avoidance only shifts it sideways.
const POSITIONER = {
  side: "top",
  align: "start",
  sideOffset: 6,
  collisionAvoidance: { side: "none", align: "shift", fallbackAxisSide: "none" },
  className: "z-50 w-[min(21rem,calc(100vw-1.5rem))] outline-none",
} as const;

const POPUP_CLASS =
  "absolute inset-x-0 bottom-0 origin-bottom-left rounded-composer bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

const LIST_CLASS =
  "max-h-[min(18rem,calc(var(--available-height,100dvh)-9rem))] scroll-py-1 overflow-y-auto overscroll-contain";

export const LOCATION_TRIGGER_CLASS = pillTriggerClass(
  cn("max-w-[min(22rem,50vw)]", TRAY_YIELDS_FIRST),
  "bare",
);

export interface FormSeed {
  readonly name: string;
  readonly base: string | null;
}

export interface SwitcherView {
  readonly tab: LocationTab;
  readonly query: string;
  readonly openForm: (seed?: Partial<FormSeed>) => void;
  readonly close: () => void;
}

export interface FormActions {
  readonly cancel: () => void;
  readonly close: () => void;
}

const isTypingTarget = (target: EventTarget) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

const chordEnv = {
  isMac: IS_MAC,
  isDesktop: typeof window !== "undefined" && getDesktopBridge() !== null,
};

export function LocationSwitcher({
  label,
  triggerLabel,
  trigger,
  currentTab,
  worktreeCount,
  createBlockedReason,
  onOpen,
  onWarm,
  renderList,
  renderForm,
}: {
  readonly label: string;
  readonly triggerLabel: string;
  readonly trigger: ReactNode;
  readonly currentTab: LocationTab;
  readonly worktreeCount: number | null;
  readonly createBlockedReason: string | null;
  readonly onOpen: () => void;
  readonly onWarm: () => void;
  readonly renderList: (view: SwitcherView) => ReactNode;
  readonly renderForm: (seed: FormSeed, actions: FormActions) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<LocationTab>(currentTab);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [form, setForm] = useState<FormSeed | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const returnFocus = useComposerReturnFocus(popupRef);
  // Base UI reports no close type when a picked row closes the popover itself.
  const lastInputRef = useRef<"keyboard" | "mouse">("mouse");

  const reshape = (change: () => void) => {
    unpinList();
    settleMorphedContent(bodyRef.current);
    change();
  };

  // Typing narrows the list; holding its height keeps the morph for tab and form switches only.
  const unpinList = () => {
    if (listRef.current !== null) listRef.current.style.minHeight = "";
  };

  const pinList = () => {
    const list = listRef.current;
    if (list !== null && list.style.minHeight === "")
      list.style.minHeight = `${list.offsetHeight}px`;
  };

  const changeQuery = (next: string) => {
    if (next === "") unpinList();
    else pinList();
    setQuery(next);
  };

  // Base UI pulls focus back to the popup a frame after the focused field unmounts, so the
  // filter has to take focus in the same tick the form leaves the DOM.
  const closeForm = () => {
    reshape(() => flushSync(() => setForm(null)));
    filterRef.current?.focus();
  };

  const view: SwitcherView = {
    tab,
    query: deferredQuery,
    openForm: (seed) => {
      if (createBlockedReason !== null) return;
      reshape(() => {
        setTab("worktree");
        setForm({ name: seed?.name ?? "", base: seed?.base ?? null });
      });
    },
    close: () => setOpen(false),
  };

  const rows = () => [
    ...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-row-main]:not(:disabled)") ??
      []),
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (form !== null) return;

    if (isNewWorktreeChord(event, chordEnv)) {
      event.preventDefault();
      view.openForm({ name: query.trim() });
      return;
    }

    if (event.key === "/" && !isTypingTarget(event.target)) {
      event.preventDefault();
      filterRef.current?.focus();
      return;
    }

    moveRovingFocus(event);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && form !== null && details.reason === "escape-key") {
          details.cancel();
          closeForm();
          return;
        }

        setOpen(next);
        if (!next) return;
        lastInputRef.current = "mouse";
        setTab(currentTab);
        setQuery("");
        setForm(null);
        onOpen();
      }}
    >
      <Popover.Trigger
        aria-label={triggerLabel}
        className={LOCATION_TRIGGER_CLASS}
        onPointerEnter={onWarm}
        onPointerDown={onWarm}
        onFocus={onWarm}
      >
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...POSITIONER}>
          <Popover.Popup
            ref={popupRef}
            aria-label={label}
            initialFocus={filterRef}
            finalFocus={
              returnFocus && ((closeType) => returnFocus(closeType || lastInputRef.current))
            }
            onKeyDown={onKeyDown}
            onKeyDownCapture={() => {
              lastInputRef.current = "keyboard";
            }}
            onPointerDownCapture={() => {
              lastInputRef.current = "mouse";
            }}
            data-location-popup=""
            className={POPUP_CLASS}
          >
            <ComposerEditorContext value={null}>
              <div className="p-0.5">
                <LocationTabs
                  tab={tab}
                  worktreeCount={worktreeCount}
                  onTabChange={(next) => reshape(() => setTab(next))}
                />
              </div>
              <MorphHeight>
                <div ref={bodyRef}>
                  {form === null ? (
                    <>
                      <div className="px-0.5 pt-1.5 pb-0.5">
                        <FilterField
                          query={query}
                          inputRef={filterRef}
                          placeholder={
                            tab === "worktree" ? "Filter worktrees and branches" : "Filter branches"
                          }
                          onQueryChange={changeQuery}
                          onClear={() => {
                            changeQuery("");
                            filterRef.current?.focus();
                          }}
                          onFirstRow={() => rows()[0]?.focus()}
                          onSubmit={() => rows()[0]?.click()}
                        />
                      </div>
                      <div ref={listRef} className={LIST_CLASS}>
                        {renderList(view)}
                      </div>
                      <NewWorktreeFooter
                        shortcut={newWorktreeShortcut(chordEnv)}
                        disabledReason={createBlockedReason}
                        onOpen={() => view.openForm({ name: query.trim() })}
                      />
                    </>
                  ) : (
                    renderForm(form, { cancel: closeForm, close: view.close })
                  )}
                </div>
              </MorphHeight>
            </ComposerEditorContext>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
