import { motion, useReducedMotion } from "motion/react";
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useDitherBackground } from "@/components/settings/preferences.ts";
import { useDeferredReady } from "@/components/ui/useDeferredReady.ts";
import { easeOut } from "@/lib/motion.ts";
import { type RenderMode, useRenderMode } from "@/lib/renderMode.ts";
import { captureHome, type HomeFrame, playHandoff } from "./composerHandoff.ts";

const LazyHomeBackdrop = lazy(() =>
  import("@/components/backdrop/HomeBackdrop.tsx").then((m) => ({ default: m.HomeBackdrop })),
);

type Handoff = (
  section: HTMLElement | null,
  threadId: string,
  navigate: () => Promise<void>,
) => Promise<void>;
export const NewThreadHandoff = createContext<Handoff>((_, __, navigate) => navigate());

export const canGlide = (mode: RenderMode | null, reduced: boolean) =>
  mode === "hardware" && !reduced;

export function NewThreadTransition({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  const mode = useRenderMode();
  const reduced = useReducedMotion() === true;
  const enabled = canGlide(mode, reduced);
  const dither = useDitherBackground();
  const [frame, setFrame] = useState<HomeFrame | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const home = pathname === "/";
  const leaving =
    frame !== null && pathname === `/threads/${encodeURIComponent(frame.threadId)}` && enabled;
  const backdropReady = useDeferredReady(dither && mode === "hardware" && (home || leaving));

  const handoff: Handoff = async (section, threadId, navigate) => {
    if (!section || !enabled) return navigate();
    const next = captureHome(section, threadId);
    setFrame(next);
    try {
      await navigate();
    } catch (error) {
      setFrame(null);
      throw error;
    }
  };

  useLayoutEffect(() => {
    if (!frame) return;
    const clear = () => setFrame(null);
    if (leaving && layer.current) {
      const stop = playHandoff(frame, layer.current, clear);
      return () => {
        stop?.();
        clear();
      };
    }
    if (!home) clear();
  }, [frame, home, leaving]);

  return (
    <NewThreadHandoff value={handoff}>
      {children}
      {(home || leaving) && (
        <div
          ref={layer}
          inert
          className={
            leaving
              ? "pointer-events-none absolute inset-0 z-20 bg-canvas"
              : "pointer-events-none absolute inset-0 -z-10"
          }
        >
          {backdropReady && (
            <motion.div
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.48, ease: easeOut }}
              className="absolute inset-0 overflow-hidden"
            >
              <Suspense fallback={null}>
                <LazyHomeBackdrop />
              </Suspense>
            </motion.div>
          )}
        </div>
      )}
    </NewThreadHandoff>
  );
}
