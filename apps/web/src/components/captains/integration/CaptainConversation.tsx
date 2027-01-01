import { AnimatePresence } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { CrewRailLayout } from "@/components/thread/crew/CrewRailLayout.tsx";
import { InputNeededStatus, useInputNeeded } from "@/components/thread/inputNeeded.tsx";
import { ThreadPanelContext } from "@/components/thread/panelContext.ts";
import type { ThreadPanelsProps } from "@/components/thread/ThreadPanels.tsx";
import { usePanelLayout } from "@/components/thread/usePanelLayout.ts";
import { cn } from "@/lib/utils.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";
import { LiveCaptainRightPane } from "./LiveCaptainRightPane.tsx";

const OPEN_BUTTON = '[aria-label="Open panel"]';
const COMPOSER = "[data-composer-input]";
const QUESTION = "[data-question-panel]";

/** The conversation with the right pane beside, above or over it, whichever the width allows. */
export function CaptainConversation({
  thread,
  turns,
  headerMenu,
  titleSlot,
  onSendToThread,
  children,
}: ThreadPanelsProps) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const threadRef = useRef<HTMLElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const revealPermissionRef = useRef<(() => void) | null>(null);
  const layout = usePanelLayout(areaRef, paneRef);
  const workbench = useCaptainWorkbench();
  const open = workbench?.paneOpen ?? false;
  const covered = open && layout === "cover";
  const input = useInputNeeded(turns ?? [], covered);

  const focusThread = () => {
    const find = (selector: string) => threadRef.current?.querySelector<HTMLElement>(selector);
    (find(OPEN_BUTTON) ?? find(COMPOSER))?.focus();
  };
  const closePane = () => {
    const active = document.activeElement;
    const focusInPane = paneRef.current?.contains(active) === true;
    // Committed now, so focus can land in the thread that was inert.
    flushSync(() => workbench?.setPaneOpen(false));
    if (focusInPane || (covered && active === document.body)) focusThread();
  };
  const revealInput = () => {
    flushSync(() => workbench?.setPaneOpen(false));
    if (input.permissionId === null) {
      threadRef.current?.querySelector<HTMLElement>(QUESTION)?.focus();
    } else {
      revealPermissionRef.current?.();
    }
    if (threadRef.current?.contains(document.activeElement) !== true) focusThread();
  };

  useLayoutEffect(() => {
    if (!covered) return;
    const panel = paneRef.current?.querySelector<HTMLElement>("aside:not([inert])");
    if (panel?.contains(document.activeElement) === false) panel.focus({ preventScroll: true });
  }, [covered]);

  return (
    <ThreadPanelContext
      value={{
        layout,
        covered,
        title: "Panel",
        inputNeeded: input.pending,
        onClose: closePane,
        onRevealInput: revealInput,
        announce: input.announce,
        revealPermissionRef,
      }}
    >
      <div ref={areaRef} className="relative flex min-h-0 flex-1 overflow-clip">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1",
            layout === "beside"
              ? "flex"
              : "grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] [--stacked-panel:max(50%,17.5rem)]",
          )}
        >
          <section
            ref={threadRef}
            inert={covered}
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col",
              // The window controls sit over the pane while it is open.
              open && "[--desktop-controls-inset:0px]",
              layout !== "beside" && "col-start-1 row-start-1",
              open && layout === "stacked" && "h-[calc(100%-var(--stacked-panel))] self-end",
            )}
          >
            <CrewRailLayout thread={thread} headerMenu={headerMenu} titleSlot={titleSlot}>
              {children}
            </CrewRailLayout>
          </section>
          <div ref={paneRef} className="contents">
            <InputNeededStatus announcing={input.announcing} />
            <AnimatePresence key={thread.id} initial={false}>
              {open && workbench !== null && (
                <LiveCaptainRightPane
                  key="pane"
                  workbench={workbench}
                  turns={turns}
                  onSendToThread={onSendToThread}
                  onClose={closePane}
                />
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </ThreadPanelContext>
  );
}
