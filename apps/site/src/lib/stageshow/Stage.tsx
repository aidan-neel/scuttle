import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useMotion } from "@/lib/motion/MotionProvider";
import { sleepOn, tweenOn } from "@/lib/stageshow/clockTime";
import { Cursor, isCursorKind } from "@/lib/stageshow/Cursor";
import { fitStage } from "@/lib/stageshow/fit";
import type { Layout, Size } from "@/lib/stageshow/fit";
import { runSteps, Stopped } from "@/lib/stageshow/runner";
import type { RunnerHost } from "@/lib/stageshow/runner";
import { posterOf } from "@/lib/stageshow/timeline";
import type { Point, Story, Target } from "@/lib/stageshow/timeline";

interface StageProps<S> {
  readonly story: Story<S>;
  readonly sizes: Readonly<Record<Layout, Size>>;
  readonly compactBelow: number;
  readonly rest: Readonly<Record<Layout, Target>>;
  readonly label: string;
  readonly className?: string;
  readonly children: (state: S, layout: Layout) => ReactNode;
}

interface Box {
  readonly width: number;
  readonly height: number;
}

const stageScale = (root: HTMLElement) =>
  root.offsetWidth > 0 ? root.getBoundingClientRect().width / root.offsetWidth : 1;

const rectIn = (root: HTMLElement, el: Element) => {
  const outer = root.getBoundingClientRect();
  const inner = el.getBoundingClientRect();
  const scale = stageScale(root);
  return {
    height: inner.height / scale,
    width: inner.width / scale,
    x: (inner.left - outer.left) / scale,
    y: (inner.top - outer.top) / scale,
  };
};

const onstage = (root: HTMLElement, selector: string): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest("[data-offstage]"));

const under = (root: HTMLElement, selector: string, at: Point): HTMLElement[] =>
  onstage(root, selector)
    .map((el) => ({ el, r: rectIn(root, el) }))
    .filter(
      ({ r }) => at.x >= r.x && at.x <= r.x + r.width && at.y >= r.y && at.y <= r.y + r.height,
    )
    .toSorted((a, b) => a.r.width * a.r.height - b.r.width * b.r.height)
    .map(({ el }) => el);

const createHost = <S,>(
  root: HTMLElement,
  cursor: HTMLElement | null,
  layout: Layout,
  clock: ReturnType<typeof useMotion>["clock"],
  setState: (next: (state: S) => S) => void,
): RunnerHost<S> => {
  let at: Point = { x: 0, y: 0 };
  const resolve = (target: Target): Point => {
    const name = typeof target === "string" ? target : target.at;
    const el = onstage(root, `[data-target="${name}"]`)[0];
    if (!el) {
      throw new Error(`No element has data-target="${name}" in the ${layout} layout.`);
    }
    const r = rectIn(root, el);
    const fx = typeof target === "string" ? 0.5 : (target.x ?? 0.5);
    const fy = typeof target === "string" ? 0.5 : (target.y ?? 0.5);
    return { x: r.x + r.width * fx, y: r.y + r.height * fy };
  };
  const place = (point: Point) => {
    at = point;
    if (!cursor) return;
    cursor.style.transform = `translate(${point.x}px, ${point.y}px)`;
    const kind = under(root, "[data-cursor]", point)[0]?.dataset["cursor"];
    cursor.dataset["kind"] = isCursorKind(kind) ? kind : "pointer";
    const hovered = new Set(under(root, "[data-target]", point));
    for (const el of root.querySelectorAll<HTMLElement>("[data-target]")) {
      el.toggleAttribute("data-hover", hovered.has(el));
    }
  };
  return {
    mark: (beat) => {
      root.dataset["beat"] = beat;
    },
    place,
    position: () => at,
    press: (down) => {
      cursor?.toggleAttribute("data-pressed", down);
      const target = under(root, "[data-target]", at)[0];
      if (down) target?.setAttribute("data-pressed", "");
      else
        for (const el of root.querySelectorAll("[data-pressed]"))
          el.removeAttribute("data-pressed");
    },
    resolve,
    sleep: (ms, signal) => sleepOn(clock, ms, signal),
    tween: (ms, frame, signal) => tweenOn(clock, ms, frame, signal),
    update: (next) => {
      setState(next);
      requestAnimationFrame(() => place(at));
    },
  };
};

export const Stage = <S,>({
  story,
  sizes,
  compactBelow,
  rest,
  label,
  className,
  children,
}: StageProps<S>) => {
  const { clock, paused, reducedMotion } = useMotion();
  const fitRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [state, setState] = useState<S>(() => (reducedMotion ? posterOf(story) : story.initial));

  useLayoutEffect(() => {
    const fit = fitRef.current;
    if (!fit) return;
    const measure = () =>
      setBox((current) =>
        current?.width === fit.clientWidth && current.height === fit.clientHeight
          ? current
          : { height: fit.clientHeight, width: fit.clientWidth },
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(fit);
    return () => observer.disconnect();
  }, []);

  const frame = box ? fitStage(box, sizes, compactBelow) : null;
  const layout = frame?.layout ?? "wide";
  const ready = frame !== null;

  useEffect(() => {
    const root = rootRef.current;
    const fit = fitRef.current;
    if (!ready || !root || !fit) return;
    if (reducedMotion) {
      setState(posterOf(story));
      root.dataset["beat"] = story.posterBeat;
      return;
    }
    const host = createHost<S>(root, cursorRef.current, layout, clock, setState);
    let controller: AbortController | null = null;
    const start = () => {
      if (controller) return;
      const running = new AbortController();
      controller = running;
      setState(story.initial);
      requestAnimationFrame(() => {
        if (running.signal.aborted) return;
        host.place(host.resolve(rest[layout]));
        void (async () => {
          try {
            for (;;) await runSteps(story.steps, host, running.signal);
          } catch (error) {
            if (!(error instanceof Stopped)) throw error;
          }
        })();
      });
    };
    const stop = () => {
      controller?.abort();
      controller = null;
      setState(story.initial);
    };
    const observer = new IntersectionObserver(([entry]) =>
      entry?.isIntersecting ? start() : stop(),
    );
    observer.observe(fit);
    return () => {
      observer.disconnect();
      controller?.abort();
      controller = null;
    };
  }, [ready, layout, reducedMotion, story, clock, rest]);

  return (
    <div ref={fitRef} className={`ss-fit ${className ?? ""}`} role="img" aria-label={label}>
      {frame && (
        <div
          ref={rootRef}
          className="ss-stage"
          data-layout={layout}
          data-still={reducedMotion || undefined}
          data-paused={paused || undefined}
          style={{
            height: frame.height,
            transform: `scale(${frame.scale})`,
            width: frame.width,
          }}
        >
          <div className="ss-scene" inert>
            {children(state, layout)}
          </div>
          {reducedMotion ? null : <Cursor cursorRef={cursorRef} />}
        </div>
      )}
    </div>
  );
};
