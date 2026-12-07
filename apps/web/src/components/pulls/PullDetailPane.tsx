import {
  animate,
  motion,
  PresenceContext,
  useMotionValue,
  usePresence,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { type KeyboardEvent, type ReactNode, useContext, useEffect, useState } from "react";
import { SidebarResizeHandle } from "@/components/preview/SidebarResizeHandle.tsx";
import { clampSidebarWidth, type PaneWidthBounds } from "@/components/preview/sidebarModel.ts";
import { easeOut, spring } from "@/lib/motion.ts";
import { rightSidebarContentOpacity, rightSidebarContentX } from "@/lib/sidebarMotion.ts";

const KEEPS_ESCAPE =
  "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']";

const SWITCH_IN = { opacity: 0, y: 6 } as const;
const SWITCH_TRANSITION = { duration: 0.22, ease: easeOut } as const;

interface PullDetailPaneProps {
  readonly split: boolean;
  readonly width: number;
  readonly bounds: PaneWidthBounds;
  readonly contentKey: string;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

const closeOnEscape = (onClose: () => void) => (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
  if (target.closest(KEEPS_ESCAPE) !== null) return;
  event.preventDefault();
  onClose();
};

function useOpenProgress() {
  const [isPresent, safeToRemove] = usePresence();
  const reduceMotion = useReducedMotion() === true;
  const mountedOpen = useContext(PresenceContext)?.initial === false;
  const progress = useMotionValue(reduceMotion || mountedOpen ? 1 : 0);

  useEffect(() => {
    const target = isPresent ? 1 : 0;
    if (reduceMotion) {
      progress.jump(target);
      if (!isPresent) safeToRemove();
      return;
    }
    let cancelled = false;
    const controls = animate(progress, target, spring.sidebar);
    if (!isPresent) {
      void controls.then(() => {
        if (!cancelled) safeToRemove();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isPresent, reduceMotion, progress, safeToRemove]);

  return { isPresent, progress };
}

function SwitchingBody({ contentKey, children }: { contentKey: string; children: ReactNode }) {
  const [shownKey, setShownKey] = useState(contentKey);
  const [switched, setSwitched] = useState(false);
  if (contentKey !== shownKey) {
    setShownKey(contentKey);
    setSwitched(true);
  }

  return (
    <motion.div
      key={contentKey}
      initial={switched ? SWITCH_IN : false}
      animate={{ opacity: 1, y: 0 }}
      transition={SWITCH_TRANSITION}
      className="scrollbar-thin @container/pull min-h-0 min-w-0 flex-1 overflow-y-auto"
    >
      {children}
    </motion.div>
  );
}

export function PullDetailPane({
  split,
  width,
  bounds,
  contentKey,
  onResize,
  onResizeEnd,
  onReset,
  onClose,
  children,
}: PullDetailPaneProps) {
  if (!split) {
    return (
      <aside
        aria-label="Pull request details"
        data-pull-detail=""
        onKeyDown={closeOnEscape(onClose)}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <SwitchingBody contentKey={contentKey}>{children}</SwitchingBody>
      </aside>
    );
  }

  return (
    <SplitPane
      width={clampSidebarWidth(width, bounds)}
      bounds={bounds}
      contentKey={contentKey}
      onResize={onResize}
      onResizeEnd={onResizeEnd}
      onReset={onReset}
      onClose={onClose}
    >
      {children}
    </SplitPane>
  );
}

function SplitPane({
  width,
  bounds,
  contentKey,
  onResize,
  onResizeEnd,
  onReset,
  onClose,
  children,
}: Omit<PullDetailPaneProps, "split">) {
  const { isPresent, progress } = useOpenProgress();
  const contentWidth = useMotionValue(width);
  const frameWidth = useTransform(() => contentWidth.get() * progress.get());
  const contentOpacity = useTransform(progress, rightSidebarContentOpacity);
  const contentX = useTransform(progress, rightSidebarContentX);

  useEffect(() => {
    contentWidth.set(width);
  }, [width, contentWidth]);

  const resize = (next: number) => {
    contentWidth.set(clampSidebarWidth(next, bounds));
    onResize(next);
  };

  return (
    <motion.aside
      aria-label="Pull request details"
      data-pull-detail=""
      inert={!isPresent}
      onKeyDown={closeOnEscape(onClose)}
      style={{ width: frameWidth }}
      className="relative flex min-h-0 shrink-0 flex-col"
    >
      {isPresent && (
        <SidebarResizeHandle
          width={width}
          bounds={bounds}
          label="Resize pull request details"
          tone="accent"
          onResize={resize}
          onResizeEnd={onResizeEnd}
          onReset={onReset}
        />
      )}
      <div className="relative flex min-h-0 flex-1 overflow-clip border-l border-line">
        <motion.div
          style={{ width, opacity: contentOpacity, x: contentX }}
          className="flex min-h-0 shrink-0 flex-col"
        >
          <SwitchingBody contentKey={contentKey}>{children}</SwitchingBody>
        </motion.div>
      </div>
    </motion.aside>
  );
}
