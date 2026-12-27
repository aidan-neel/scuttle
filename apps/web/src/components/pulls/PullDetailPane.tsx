import {
  AnimatePresence,
  animate,
  motion,
  PresenceContext,
  useIsPresent,
  useMotionValue,
  usePresence,
  useTransform,
} from "motion/react";
import {
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react";
import { SidebarResizeHandle } from "@/components/preview/SidebarResizeHandle.tsx";
import { clampSidebarWidth, type PaneWidthBounds } from "@/components/preview/sidebarModel.ts";
import { crossfade, fadeAway, REDUCED_MOTION_QUERY, spring } from "@/lib/motion.ts";
import { useMediaQuery } from "@/lib/sidebarDrawer.ts";
import { rightSidebarContentOpacity, rightSidebarContentX } from "@/lib/sidebarMotion.ts";

const KEEPS_ESCAPE =
  "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']";

const BODY_FADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: fadeAway },
  transition: crossfade,
} as const;

const closeOnEscape = (onClose: () => void) => (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
  if (target.closest(KEEPS_ESCAPE) !== null) return;
  event.preventDefault();
  onClose();
};

function BodyLayer({ children }: { readonly children: ReactNode }) {
  const isPresent = useIsPresent();

  return (
    <motion.div
      {...BODY_FADE}
      inert={!isPresent}
      data-pull-body=""
      className="scrollbar-thin @container/pull absolute inset-0 overflow-y-auto"
    >
      {children}
    </motion.div>
  );
}

function PaneBody({
  contentKey,
  children,
}: {
  readonly contentKey: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <AnimatePresence initial={false}>
        <BodyLayer key={contentKey}>{children}</BodyLayer>
      </AnimatePresence>
    </div>
  );
}

export function PullDetailPage({
  label = "Pull request details",
  contentKey,
  onClose,
  children,
}: {
  readonly label?: string;
  readonly contentKey: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <aside
      aria-label={label}
      data-pull-detail=""
      onKeyDown={closeOnEscape(onClose)}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PaneBody contentKey={contentKey}>{children}</PaneBody>
    </aside>
  );
}

function useOpenProgress() {
  const [isPresent, safeToRemove] = usePresence();
  const reduceMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const mountedOpen = useContext(PresenceContext)?.initial === false;
  const progress = useMotionValue(reduceMotion || mountedOpen ? 1 : 0);
  const [settled, setSettled] = useState(reduceMotion || mountedOpen);
  const instant = useEffectEvent(() => reduceMotion);
  const removed = useEffectEvent(() => safeToRemove?.());

  useEffect(() => {
    const target = isPresent ? 1 : 0;
    const finish = () => (isPresent ? setSettled(true) : removed());
    if (!isPresent) setSettled(false);
    if (instant()) {
      progress.jump(target);
      finish();
      return;
    }

    let cancelled = false;
    void animate(progress, target, spring.sidebar).then(() => {
      if (!cancelled) finish();
    });

    return () => {
      cancelled = true;
    };
  }, [isPresent, progress]);

  return { isPresent, settled, progress };
}

export function PullDetailPane({
  label = "Pull request details",
  width,
  bounds,
  contentKey,
  onResize,
  onResizeEnd,
  onReset,
  onClose,
  children,
}: {
  readonly label?: string;
  readonly width: number;
  readonly bounds: PaneWidthBounds;
  readonly contentKey: string;
  readonly onResize: (width: number) => void;
  readonly onResizeEnd: () => void;
  readonly onReset: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const shown = clampSidebarWidth(width, bounds);
  const { isPresent, settled, progress } = useOpenProgress();
  const contentWidth = useMotionValue(shown);
  const frameWidth = useTransform(() => contentWidth.get() * progress.get());
  const contentOpacity = useTransform(progress, rightSidebarContentOpacity);
  const contentX = useTransform(progress, rightSidebarContentX);

  useLayoutEffect(() => {
    contentWidth.set(shown);
  }, [shown, contentWidth]);

  const resize = (next: number) => {
    contentWidth.set(clampSidebarWidth(next, bounds));
    onResize(next);
  };

  return (
    <motion.aside
      aria-label={label}
      data-pull-detail=""
      inert={!isPresent}
      onKeyDown={closeOnEscape(onClose)}
      style={{ width: frameWidth }}
      className="relative flex min-h-0 shrink-0 flex-col"
    >
      {isPresent && settled && (
        <SidebarResizeHandle
          width={shown}
          bounds={bounds}
          label={`Resize ${label.toLowerCase()}`}
          tone="accent"
          onResize={resize}
          onResizeEnd={onResizeEnd}
          onReset={onReset}
        />
      )}
      <div className="relative flex min-h-0 flex-1 overflow-clip border-l border-line">
        <motion.div
          style={{ width: contentWidth, opacity: contentOpacity, x: contentX }}
          className="flex min-h-0 shrink-0 flex-col"
        >
          <PaneBody contentKey={contentKey}>{children}</PaneBody>
        </motion.div>
      </div>
    </motion.aside>
  );
}
