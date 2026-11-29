import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useMotion } from "@/lib/motion/MotionProvider";

interface RollProps {
  readonly children: string;
  readonly stagger?: number;
  readonly align?: "start" | "end";
  readonly className?: string;
}

interface RollView {
  readonly text: string;
  readonly head: number;
  readonly tail: number;
  readonly old: string;
  readonly key: number;
  readonly numeric: boolean;
}

const NUMERIC = /^[\d.,$€£%+\-−\s]*$/;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

export const diffSpan = (a: string, b: string) => {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail += 1;
  }
  const numeric = NUMERIC.test(a.slice(head, a.length - tail) + b.slice(head, b.length - tail));
  if (!numeric) {
    while (head > 0 && !isSpace(b[head - 1]) && !isSpace(b[head])) head -= 1;
    while (tail > 0 && !isSpace(b[b.length - tail - 1]) && !isSpace(b[b.length - tail])) tail -= 1;
  }
  return { head, numeric, tail };
};

const settled = (text: string): RollView => ({
  head: 0,
  key: 0,
  numeric: true,
  old: "",
  tail: 0,
  text,
});

export const Roll = ({ children, stagger = 45, align = "start", className }: RollProps) => {
  const { reducedMotion } = useMotion();
  const [view, setView] = useState<RollView>(() => settled(children));
  const mid = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (reducedMotion) {
      setView(settled(children));
      return;
    }
    if (view.text === children) return;
    const { head, tail, numeric } = diffSpan(view.text, children);
    const key = view.key + 1;
    setView({
      head,
      key,
      numeric,
      old: view.text.slice(head, view.text.length - tail),
      tail,
      text: children,
    });
    const timer = setTimeout(
      () => setView((current) => (current.key === key ? { ...current, old: "" } : current)),
      700,
    );
    return () => clearTimeout(timer);
  }, [children, reducedMotion, view.text, view.key]);

  useLayoutEffect(() => {
    const el = mid.current;
    const live = el?.querySelector<HTMLElement>("[data-live]");
    const out = el?.querySelector<HTMLElement>("[data-out]");
    if (!el || !live) return;
    const width = (node: HTMLElement) => Number.parseFloat(getComputedStyle(node).width) || 0;
    const next = width(live);
    if (reducedMotion || view.key === 0) {
      el.style.transition = "none";
      el.style.width = `${next}px`;
      return;
    }
    const start = out ? width(out) : 0;
    el.style.transition = "none";
    el.style.width = `${start}px`;
    void el.offsetWidth;
    el.style.transition = "";
    const widest = Math.max(next, start);
    el.style.width = `${widest}px`;
    if (widest === next) return;
    const timer = setTimeout(() => {
      el.style.width = `${next}px`;
    }, 360);
    return () => clearTimeout(timer);
  }, [view.key, reducedMotion]);

  const shown = reducedMotion ? settled(children) : view;
  const { text, head, tail, old, key, numeric } = shown;
  const now = text.slice(head, text.length - tail);
  const units = numeric ? [...now] : now.split(/(?<=\s)/);

  return (
    <span className={`ss-roll ${className ?? ""}`} data-align={align}>
      {text.slice(0, head)}
      <span ref={mid} className="ss-roll-mid">
        {old ? (
          <span key={`o${key}`} className="ss-roll-item" data-out="">
            {old}
          </span>
        ) : null}
        <span key={`n${key}`} className="ss-roll-item" data-live="">
          {key > 0
            ? units.map((unit, index) => (
                <span
                  key={`${key}-${index}`}
                  className="ss-roll-char"
                  style={{ animationDelay: `${index * stagger}ms` }}
                >
                  {unit}
                </span>
              ))
            : now}
        </span>
      </span>
      {text.slice(text.length - tail)}
    </span>
  );
};
